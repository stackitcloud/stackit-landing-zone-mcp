import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { loadSource, loadSourceBundle } from "./source.mjs";

const source = process.env.LZ_ACCELERATOR_DIR
	? await loadSource(
			process.env.LZ_ACCELERATOR_DIR,
			process.env.LZ_ACCELERATOR_REF,
		)
	: await loadSourceBundle(
			fileURLToPath(new URL("../accelerator", import.meta.url)),
		);
const { domain, ref, revision } = source;
const tools = [];
const valuesSchema = z.record(z.string(), z.json());
const revisionSchema = z.string().regex(/^[a-f0-9]{40}$/);
const requiredUuid = z
	.uuid()
	.refine((value) => value !== "00000000-0000-0000-0000-000000000000");
const upstream = `https://github.com/stackitcloud/stackit-landing-zone/blob/${revision}`;

function tool(name, description, inputSchema, handle) {
	tools.push([
		name,
		{
			description,
			inputSchema: z.object(inputSchema),
			annotations: { readOnlyHint: true },
		},
		(input) => {
			try {
				const result = handle(input);
				return {
					structuredContent: result,
					content: [{ type: "text", text: JSON.stringify(result) }],
					...(result.ok === false ? { isError: true } : {}),
				};
			} catch (error) {
				const issues =
					error instanceof z.ZodError
						? error.issues.map(({ path, message }) => ({
								path: path.join("."),
								message,
							}))
						: [
								{
									message:
										error instanceof Error
											? error.message
											: "Configuration failed.",
								},
							];
				const result = { ok: false, ref, revision, issues };
				return {
					isError: true,
					structuredContent: result,
					content: [{ type: "text", text: JSON.stringify(result) }],
				};
			}
		},
	]);
}

function checkRevision(selected) {
	if (selected !== revision)
		throw new Error(
			`Configuration expects ${selected}; this server uses ${revision}.`,
		);
}

function platformNetworks(values) {
	const regional = Object.values(values.connectivity_regions ?? {});
	return regional.length ? regional : [values.connectivity ?? {}];
}

function hasFirewall(network) {
	return network.firewall != null || Object.keys(network.firewalls ?? {}).length > 0;
}

function file(entrypoint, filename, content) {
	return { ok: true, ref, revision, entrypoint, filename, content };
}

tool(
	"landing_zone_knowledge",
	"Read source-backed STACKIT guidance about a Landing Zone topic.",
	{
		topic: z.enum(["accelerator", "provider", "regions", ...source.docs]),
		language: z.enum(["en", "de"]).default("en"),
	},
	({ topic, language }) => {
		if (topic === "provider" || topic === "regions") {
			const path = topic === "provider" ? "src/README.md" : "src/variables.tf";
			return {
				ref,
				revision,
				documentation: [
					{ url: `${upstream}/${path}` },
					{
						url:
							topic === "provider"
								? "https://docs.stackit.cloud/developer-tools/stackit-iac/stackit-terraform-provider/"
								: "https://docs.stackit.cloud/platform/regions/",
					},
				],
			};
		}
		const path =
			topic === "accelerator"
				? language === "de"
					? "README.de.md"
					: "README.md"
				: `${source.directoryPath}/${topic}${language === "de" ? ".de" : ""}.md`;
		const fullText = source.readTracked(path);
		return {
			ref,
			revision,
			documentation: [
				{
					url: `${upstream}/${path}`,
					text: fullText.slice(0, 18000),
					truncated: fullText.length > 18000,
				},
			],
		};
	},
);

tool(
	"find_platform_templates",
	"Find Accelerator Platform templates based on required networking features. Several matches can be valid.",
	{
		centralNetwork: z.boolean().optional(),
		firewall: z.boolean().optional(),
		multipleAreas: z.boolean().optional(),
		multipleRegions: z.boolean().optional(),
	},
	(criteria) => {
		const matches = domain.catalogue.templates.flatMap(
			({ id, source: path, values }) => {
				const networks = platformNetworks(values);
				const areaCount = (network) =>
					Object.keys(network.network_areas ?? {}).length +
					Number(network.network_area != null);
				const features = {
					centralNetwork: networks.some((network) => areaCount(network) > 0),
					firewall: networks.some(hasFirewall),
					multipleAreas: networks.some((network) => areaCount(network) > 1),
					multipleRegions: networks.length > 1,
				};
				if (
					!Object.entries(criteria).every(
						([key, value]) => features[key] === value,
					)
				)
					return [];
				return [{ id, features, source: `${upstream}/${path}` }];
			},
		);
		return { ref, revision, matches };
	},
);

tool(
	"platform_input_schema",
	"Get generated Accelerator field definitions and example values from a Platform template. Request named top-level fields for detail.",
	{
		templateId: z.string(),
		fields: z.array(z.string()).max(12).default([]),
	},
	({ templateId, fields }) => {
		const template = domain.catalogue.templates.find(
			({ id }) => id === templateId,
		);
		if (!template) throw new Error(`Unknown Platform template: ${templateId}`);
		const inputs = domain.acceleratorInputs.filter(
			(input) =>
				!input.sensitive && domain.inputGroup(input.name) !== "credentials",
		);
		const definitions = fields.length
			? fields.map((name) => {
					const input = inputs.find((entry) => entry.name === name);
					if (!input) throw new Error(`Unknown public Platform input: ${name}`);
					return {
						...input,
						...(Object.hasOwn(template.values, name)
							? { exampleValue: template.values[name] }
							: {}),
					};
				})
			: inputs.map(({ name, required }) => ({ name, required }));
		return { ref, revision, templateId, definitions };
	},
);

tool(
	"export_platform_tfvars",
	"Validate and render Platform configuration for src. Supply the actual organization, owner and company details. Each override replaces a whole top-level Terraform value.",
	{
		revision: revisionSchema,
		templateId: z.string(),
		organizationId: requiredUuid,
		ownerEmail: z.email(),
		companyName: z.string().trim().min(1),
		companyCode: z.string().trim().min(1),
		overrides: valuesSchema.default({}),
	},
	({
		revision: selected,
		templateId,
		organizationId,
		ownerEmail,
		companyName,
		companyCode,
		overrides,
	}) => {
		checkRevision(selected);
		const identity = {
			organization_id: organizationId,
			owner_email: ownerEmail,
			company_name: companyName,
			company_code: companyCode,
		};
		if (Object.keys(identity).some((key) => Object.hasOwn(overrides, key))) {
			throw new Error(
				"Set organization and company details outside overrides.",
			);
		}
		const template = domain.catalogue.templates.find(
			({ id }) => id === templateId,
		);
		if (!template) throw new Error(`Unknown Platform template: ${templateId}`);
		const platformDraft = domain.createEditorConfiguration(
			templateId,
			organizationId,
		);
		const values = {
			...domain.compileCommonConfiguration(platformDraft),
			...overrides,
			...identity,
		};
		const issues = domain.validatePublicInputs(values);
		if (issues.length) return { ok: false, ref, revision, issues };
		const draft = domain.commonConfigurationFromValues(
			template,
			organizationId,
			templateId,
			values,
		);
		const findings = domain
			.assessCommonConfiguration(draft)
			.findings.filter(({ scope }) => scope === "configuration");
		if (findings.some(({ severity }) => severity === "error"))
			return { ok: false, ref, revision, issues: findings };
		return {
			...file("src", "platform.tfvars", domain.exportCommonTfvars(draft)),
			...(platformNetworks(values).some(hasFirewall) && {
				firewallImage: {
					setup: `${upstream}/docs/getting-started.md#2-download-the-opnsense-firewall-image-hub-spoke--firewall-only`,
					repository: "https://github.com/stackitcloud/stackit-landing-zone-opnsense",
					instructions: "Prepare the OPNsense image in the matching Accelerator checkout before OpenTofu plan and apply. Keep the same image selection for both.",
				},
			}),
			findings,
		};
	},
);

tool(
	"application_targets",
	"List compatible Public or Corporate targets from a supplied Platform contract. A documented target is required for a separate Application Landing Zone.",
	{
		platformContract: valuesSchema,
		kind: z.enum(["public", "corporate"]).optional(),
		region: z.enum(["eu01", "eu02"]).optional(),
	},
	({ platformContract, kind, region }) => {
		const { targets } = domain.platformContractSchema.parse(platformContract);
		return {
			ref,
			revision,
			matches: Object.entries(targets).flatMap(([key, target]) => {
				const targetKind = target.corporate ? "corporate" : "public";
				if (
					(kind && kind !== targetKind) ||
					(region && region !== target.region)
				)
					return [];
				return [{ key, kind: targetKind, region: target.region }];
			}),
		};
	},
);

tool(
	"export_application_tfvars",
	"Compile a supplied Configurator Application template and Platform contract into native variables for src/application. Supply a matching revision, a chosen target, a stable instance ID and the intended owner email.",
	{
		revision: revisionSchema,
		platformContract: valuesSchema,
		template: valuesSchema,
		instanceId: requiredUuid,
		ownerEmail: z.email(),
		name: z.string().trim().min(1).max(40),
		targetKey: z.string(),
		parameters: valuesSchema.optional(),
	},
	({
		revision: selected,
		platformContract,
		template,
		instanceId,
		ownerEmail,
		name,
		targetKey,
		parameters,
	}) => {
		checkRevision(selected);
		const platform = domain.platformContractSchema.parse(platformContract);
		const compiled = domain.compileApplicationPlan({
			platform,
			template,
			context: {
				// The pure compiler requires actor metadata. The standalone export uses
				// only its variable values and makes no verified identity claim.
				tenant_id: platform.tenant_id,
				user_id: instanceId,
				instance_id: instanceId,
				role: "application-owner",
				verified_stackit_email: ownerEmail,
				stackit_organization_id: platform.organization_id,
				allowed_accelerator_revision: revision,
			},
			request: {
				name,
				target_key: targetKey,
				...(parameters === undefined ? {} : { parameters }),
			},
		});
		// Omit the SaaS marker so the separate native root supplies its own default.
		const { configurator_execution: _, ...application } =
			compiled.variables.application;
		const content = JSON.stringify(
			{ platform_contract: compiled.variables.platform_contract, application },
			null,
			2,
		);
		return file("src/application", "application.tfvars.json", `${content}\n`);
	},
);

function createLandingZoneServer() {
	const server = new McpServer({
		name: "stackit-landing-zone",
		version: "0.0.1",
	});
	for (const registration of tools) server.registerTool(...registration);
	return server;
}

if (process.env.LZ_MCP_HTTP_PORT || process.env.PORT) {
	const { startHttp } = await import("./http.mjs");
	await startHttp(createLandingZoneServer);
} else {
	const transport = new StdioServerTransport();
	if (process.env.LZ_MCP_TRACE_STDIO === "1") {
		const { traceStdio } = await import("./trace-stdio.mjs");
		traceStdio(transport);
	}
	await createLandingZoneServer().connect(transport);
}
