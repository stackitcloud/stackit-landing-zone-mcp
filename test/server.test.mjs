import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
	mkdtemp,
	mkdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { parse } from "@cdktf/hcl2json";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const source = resolve(
	process.env.LZ_ACCELERATOR_DIR ?? "../stackit-landing-zone",
);
const ref = process.env.LZ_ACCELERATOR_REF ?? "main";
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
	cwd: source,
	encoding: "utf8",
}).trim();
const organizationId = "00000000-0000-4000-8000-000000000001";
const instanceId = "00000000-0000-4000-8000-000000000002";
const areaId = "00000000-0000-4000-8000-000000000003";
const scenarioFile =
	"landing-zone-configurator/app/scripts/assistant-scenarios.ts";

async function connect(t, directory = source, selectedRef = ref) {
	const client = new Client({
		name: "landing-zone-mcp-tests",
		version: "0.0.1",
	});
	t.after(() => client.close());
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: ["src/server.mjs"],
		env: { LZ_ACCELERATOR_DIR: directory, LZ_ACCELERATOR_REF: selectedRef },
		stderr: "pipe",
	});
	const messages = [];
	transport.stderr.on("data", (data) => messages.push(data.toString()));
	await client.connect(transport).catch((error) => {
		throw new Error(messages.join("").trim() || error.message, {
			cause: error,
		});
	});
	return client;
}

async function call(client, name, args) {
	const response = await client.callTool({ name, arguments: args });
	assert.ok(response.structuredContent, JSON.stringify(response));
	return response.structuredContent;
}

async function startHttp(t, environment) {
	const env = { ...process.env };
	delete env.PORT;
	delete env.LZ_MCP_HTTP_PATH;
	delete env.LZ_MCP_OAUTH_ISSUER;
	delete env.LZ_MCP_OAUTH_JWKS_URL;
	const child = spawn(process.execPath, ["src/server.mjs"], {
		env: {
			...env,
			LZ_ACCELERATOR_DIR: source,
			LZ_ACCELERATOR_REF: ref,
			LZ_MCP_HTTP_PORT: "0",
			LZ_MCP_HTTP_HOST: "127.0.0.1",
			...environment,
		},
		stdio: ["ignore", "ignore", "pipe"],
	});
	t.after(() => child.kill());
	return new Promise((resolvePort, reject) => {
		child.once("error", reject);
		child.once("exit", (code) =>
			reject(new Error(`HTTP server exited with ${code}`)),
		);
		createInterface({ input: child.stderr }).on("line", (line) => {
			const match = line.match(
				/^MCP HTTP listening on (?:127\.0\.0\.1|0\.0\.0\.0):(\d+)$/,
			);
			if (match) resolvePort(match[1]);
		});
	});
}

test("Streamable HTTP serves current and legacy MCP clients as JSON", {
	timeout: 10000,
}, async (t) => {
	const port = await startHttp(t, { LZ_MCP_HTTP_PATH: "/test/mcp" });
	const url = new URL(`http://127.0.0.1:${port}/test/mcp`);
	assert.equal((await fetch(new URL("/mcp", url))).status, 404);
	assert.equal(
		(await fetch(url, { headers: { Origin: "https://example.test" } })).status,
		403,
	);
	const client = new Client({ name: "http-mcp-tests", version: "0.0.1" });
	t.after(() => client.close());
	await client.connect(new StreamableHTTPClientTransport(url));
	const result = await call(client, "find_platform_templates", {
		centralNetwork: false,
	});
	assert.deepEqual(
		result.matches.map(({ id }) => id),
		["standalone"],
	);
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {
				protocolVersion: "2025-11-25",
				capabilities: {},
				clientInfo: { name: "legacy-test", version: "1.0" },
			},
		}),
	});
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type"), /^application\/json/);
	assert.equal((await response.json()).result.protocolVersion, "2025-11-25");
});

test("Cloud Foundry mode serves tools with no issuer or credentials when auth is disabled", {
	timeout: 10000,
}, async (t) => {
	const port = await startHttp(t, {
		PORT: "0",
		LZ_MCP_PUBLIC_ORIGIN: "https://127.0.0.1",
		LZ_MCP_AUTH_MODE: "none",
	});
	const url = new URL(`http://127.0.0.1:${port}/mcp`);
	assert.equal((await fetch(new URL("/healthz", url))).status, 200);
	assert.equal(
		(await fetch(new URL("/.well-known/oauth-protected-resource/mcp", url)))
			.status,
		404,
	);
	const client = new Client({ name: "hosted-noauth-tests", version: "0.0.1" });
	t.after(() => client.close());
	await client.connect(new StreamableHTTPClientTransport(url));
	assert.ok(
		(await client.listTools()).tools.some(
			({ name }) => name === "export_platform_tfvars",
		),
	);
	const result = await call(client, "find_platform_templates", {
		centralNetwork: false,
	});
	assert.ok(result.matches.some(({ id }) => id === "standalone"));
});

function applicationFixture(prefixLength) {
	const baseTarget = {
		folder_id: organizationId,
		region: "eu01",
		firewall_next_hop_ip: null,
	};
	return {
		revision,
		platformContract: {
			schema_version: 1,
			tenant_id: organizationId,
			revision: organizationId,
			organization_id: organizationId,
			targets: {
				corporate: {
					...baseTarget,
					corporate: true,
					network_area_id: areaId,
					ipv4_nameservers: ["192.0.2.53"],
				},
				public: {
					...baseTarget,
					corporate: false,
					network_area_id: null,
					ipv4_nameservers: null,
				},
			},
		},
		template: {
			schema_version: 2,
			id: "central",
			status: "published",
			version: 1,
			env: "dev",
			platform_revision: organizationId,
			tenant_id: organizationId,
			accelerator_revision: revision,
			target_keys: ["corporate"],
			apply_policy: "approval-required",
			network_enabled: true,
			network_prefix_length: prefixLength,
			parameter_policy: { schema_version: 1, fields: {} },
			services: {
				secretsmanager_enabled: true,
				observability: {
					enabled: false,
					plan_name: "Observability-Starter-EU01",
					acl: [],
				},
			},
		},
		instanceId,
		ownerEmail: "owner@example.com",
		name: "Central",
		targetKey: "corporate",
	};
}

test("MCP discovery, reviewed knowledge and template selection", async (t) => {
	const client = await connect(t);
	const { tools } = await client.listTools();
	assert.deepEqual(tools.map(({ name }) => name).sort(), [
		"application_targets",
		"export_application_tfvars",
		"export_platform_tfvars",
		"find_platform_templates",
		"landing_zone_knowledge",
		"platform_input_schema",
	]);
	const docs = await call(client, "landing_zone_knowledge", {
		topic: "audit-logs",
		language: "de",
	});
	assert.match(docs.documentation[0].url, new RegExp(revision));
	assert.match(docs.documentation[0].text, /telemetry/i);
	const options = await call(client, "find_platform_templates", {
		centralNetwork: true,
		firewall: true,
		multipleAreas: false,
		multipleRegions: false,
	});
	assert.deepEqual(
		options.matches.map(({ id }) => id),
		["hub-and-spoke-firewall"],
	);
});

test("Firewall exports link the matching image setup outside the HCL file", async (t) => {
	const client = await connect(t);
	const result = await call(client, "export_platform_tfvars", {
		templateId: "hub-and-spoke-firewall",
		revision,
		organizationId,
		ownerEmail: "owner@example.test",
		companyName: "Example GmbH",
		companyCode: "exg",
	});
	assert.equal(result.ok, true, JSON.stringify(result.issues));
	assert.ok(result.firewallImage.setup.includes(`/${revision}/docs/getting-started.md#`));
	assert.equal(result.firewallImage.repository, "https://github.com/stackitcloud/stackit-landing-zone-opnsense");
	const variables = await parse(result.filename, result.content);
	assert.ok(variables.connectivity.firewall);
	assert.equal(variables.firewallImage, undefined);
});

test("Configurator scenario editor-audit-complete: canonical Platform HCL export", async (t) => {
	const client = await connect(t);
	const scenarios = await readFile(join(source, scenarioFile), "utf8");
	assert.match(scenarios, /id: "editor-audit-complete"/);
	const input = {
		templateId: "standalone",
		revision,
		organizationId,
		ownerEmail: "owner@example.test",
		companyName: "Example GmbH",
		companyCode: "exg",
		overrides: {
			audit_logs: {
				retention_days: 90,
				acl: ["203.0.113.0/24"],
				s3_object_lock: false,
			},
		},
	};
	const result = await call(client, "export_platform_tfvars", input);
	assert.equal(result.ok, true, JSON.stringify(result));
	assert.equal(result.filename, "platform.tfvars");
	assert.equal(result.entrypoint, "src");
	assert.equal(result.firewallImage, undefined);
	const variables = await parse(result.filename, result.content);
	assert.equal(variables.organization_id, organizationId);
	assert.deepEqual(variables.audit_logs, input.overrides.audit_logs);
	assert.deepEqual(variables.landing_zones, {});
	assert.deepEqual(variables.sandboxes, []);
	const domain = await import(
		join(source, "landing-zone-configurator/app/packages/domain/dist/index.js")
	);
	const base = domain.catalogue.templates.find(
		({ id }) => id === input.templateId,
	);
	const editor = domain.createEditorConfiguration(
		input.templateId,
		organizationId,
	);
	const draft = domain.commonConfigurationFromValues(
		base,
		organizationId,
		input.templateId,
		{
			...domain.compileCommonConfiguration(editor),
			...input.overrides,
			organization_id: organizationId,
			owner_email: input.ownerEmail,
			company_name: input.companyName,
			company_code: input.companyCode,
		},
	);
	assert.equal(result.content, domain.exportCommonTfvars(draft));
	const invalid = await call(client, "export_platform_tfvars", {
		...input,
		overrides: { unknown_field: true },
	});
	assert.deepEqual(invalid.issues, [
		{ path: "unknown_field", code: "unknown-input" },
	]);
	assert.equal(invalid.content, undefined);
	const stale = await call(client, "export_platform_tfvars", {
		...input,
		revision: "0".repeat(40),
	});
	assert.equal(stale.ok, false);
});

test("Configurator scenarios corporate-ipv4-explicit-proposal and corporate-ipv4-automatic-proposal", async (t) => {
	const client = await connect(t);
	const scenarios = await readFile(join(source, scenarioFile), "utf8");
	assert.match(scenarios, /id: "corporate-ipv4-explicit-proposal"/);
	assert.match(scenarios, /id: "corporate-ipv4-automatic-proposal"/);
	const input = applicationFixture(26);
	const targets = await call(client, "application_targets", {
		platformContract: input.platformContract,
		kind: "corporate",
	});
	assert.deepEqual(targets.matches, [
		{ key: "corporate", kind: "corporate", region: "eu01" },
	]);
	const explicit = await call(client, "export_application_tfvars", input);
	assert.equal(explicit.ok, true, JSON.stringify(explicit));
	assert.equal(explicit.entrypoint, "src/application");
	assert.equal(explicit.filename, "application.tfvars.json");
	const variables = JSON.parse(explicit.content);
	assert.equal(variables.application.network_prefix_length, 26);
	assert.equal(variables.application.configurator_execution, undefined);
	assert.deepEqual(variables.platform_contract.targets, {
		corporate: input.platformContract.targets.corporate,
	});
	const automatic = await call(
		client,
		"export_application_tfvars",
		applicationFixture(null),
	);
	assert.equal(automatic.ok, true, JSON.stringify(automatic));
	variables.application.network_prefix_length = null;
	assert.deepEqual(JSON.parse(automatic.content), variables);
	const invalid = await call(client, "export_application_tfvars", {
		...input,
		targetKey: "public",
	});
	assert.equal(invalid.ok, false);
	assert.equal(invalid.content, undefined);
});

test("loads an alternate Git ref and stops on a changed native input contract", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "lz-mcp-ref-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	const git = (...args) =>
		execFileSync(
			"git",
			[
				"-c",
				"user.name=Local test",
				"-c",
				"user.email=test@example.com",
				...args,
			],
			{ cwd: directory, encoding: "utf8" },
		).trim();
	git("init", "-q", "-b", "main");
	const files = ["src/variables.tf", "src/application/variables.tf"];
	for (const relativePath of files) {
		const path = join(directory, relativePath);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, await readFile(join(source, relativePath)));
	}
	git("add", "src");
	git("commit", "-qm", "Native input contracts");
	const main = git("rev-parse", "HEAD");
	git("switch", "-qc", "feature/mcp");
	git("commit", "-q", "--allow-empty", "-m", "Alternative source revision");
	const alternate = git("rev-parse", "HEAD");
	const dist = "landing-zone-configurator/app/packages/domain/dist";
	await mkdir(join(directory, dirname(dist)), { recursive: true });
	await symlink(join(source, dist), join(directory, dist), "dir");
	const client = await connect(t, directory, "feature/mcp");
	const matches = await call(client, "find_platform_templates", {
		centralNetwork: false,
	});
	assert.notEqual(matches.revision, main);
	assert.equal(matches.revision, alternate);
	assert.equal(matches.ref, "feature/mcp");
	const inputFile = join(directory, files[1]);
	await writeFile(
		inputFile,
		`${await readFile(inputFile, "utf8")}\nvariable "changed_contract" { type = string }\n`,
	);
	git("commit", "-qam", "Change the Application contract");
	await assert.rejects(
		connect(t, directory, "feature/mcp"),
		/Unqualified Accelerator input contract/,
	);
});
