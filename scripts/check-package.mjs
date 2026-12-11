import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const [directory, runtime] = process.argv.slice(2);
if (!directory)
	throw new Error("Usage: node scripts/check-package.mjs DIR [NODE]");
const root = resolve(directory);
const command = runtime ? resolve(runtime) : join(root, "runtime/node");
const license = await readFile(join(root, "LICENSE"), "utf8");
assert.match(license, /Apache License\s+Version 2\.0/);
const notices = await readFile(join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
assert.match(notices, /accelerator\/LICENSE/);
assert.match(notices, /MCP dependencies/);
assert.match(notices, /Accelerator compiler dependencies/);
for (const [, path] of notices.matchAll(/\]\(<([^>]+)>\)/g)) {
	await access(join(root, path));
}
if (!runtime) await access(join(root, "runtime/LICENSE"));
const source = JSON.parse(
	await readFile(join(root, "accelerator/source.json"), "utf8"),
);
const fixture = JSON.parse(
	await readFile(
		new URL(
			"../test/scenarios/hub-and-spoke-multi-chat.de.json",
			import.meta.url,
		),
		"utf8",
	),
);
const client = new Client({ name: "offline-release-check", version: "1.0.0" });
try {
	await client.connect(
		new StdioClientTransport({
			command,
			args: [join(root, "src/server.mjs")],
			env: { PATH: "/nonexistent" },
			stderr: "inherit",
		}),
	);
	const { tools } = await client.listTools();
	assert.ok(tools.some(({ name }) => name === "export_platform_tfvars"));
	const knowledge = await client.callTool({
		name: "landing_zone_knowledge",
		arguments: { topic: "vpn", language: "de" },
	});
	assert.match(
		knowledge.structuredContent?.documentation[0]?.text ?? "",
		/p100/,
	);
	const reply = await client.callTool({
		name: "export_platform_tfvars",
		arguments: {
			...fixture.fixtures.platformExportArguments,
			revision: source.revision,
		},
	});
	const result = reply.structuredContent;
	assert.equal(result?.filename, "platform.tfvars", JSON.stringify(reply));
	assert.equal(result.revision, source.revision);
	for (const input of [
		"connectivity",
		"devops",
		"audit_logs",
		"observability",
		"rm_folders",
	]) {
		assert.match(result.content, new RegExp(`^${input} =`, "m"));
	}
} finally {
	await client.close();
}
