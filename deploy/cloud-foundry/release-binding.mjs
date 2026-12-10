import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const cfApi = "https://api.system.01.cf.eu01.stackit.cloud";
const projects = {
	dev: "7dbff805-6788-4d5d-88c0-a5212ac5e90f",
	prod: "b601468a-e897-4f74-8e10-ac4ab1e448af",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fields = [
	"api_url",
	"environment",
	"org_id",
	"org_name",
	"origin",
	"password",
	"projectId",
	"schemaVersion",
	"space_id",
	"space_name",
	"username",
];

export function validateBinding(stage, binding, target) {
	const project = projects[stage];
	const host = stage === "prod" ? "mcp" : "mcp-dev";
	if (
		!project ||
		!binding ||
		Object.keys(binding).sort().join() !== fields.join()
	) {
		throw new Error("Missing or invalid MCP release binding shape.");
	}
	if (
		binding.schemaVersion !== 1 ||
		binding.environment !== `lzc-${stage}` ||
		binding.projectId !== project ||
		binding.api_url !== cfApi ||
		binding.origin !== `https://${host}.landing-zone.runs.onstackit.cloud` ||
		binding.org_name !== `lzc-${stage}-mcp` ||
		binding.space_name !== "mcp" ||
		!uuid.test(binding.org_id) ||
		!uuid.test(binding.space_id) ||
		binding.org_id === binding.space_id
	) {
		throw new Error(
			"MCP release binding does not match the selected deployment target.",
		);
	}
	for (const value of [binding.username, binding.password]) {
		if (typeof value !== "string" || !value || /[\r\n\0]/.test(value))
			throw new Error("Missing or invalid MCP space deployer credentials.");
	}
	if (
		stage === "dev" &&
		(!target ||
			target.project_id !== project ||
			target.org_id !== binding.org_id ||
			target.org_name !== binding.org_name ||
			target.api_url !== binding.api_url)
	) {
		throw new Error(
			"Dev platform and runtime state refer to different MCP targets.",
		);
	}
	return binding;
}

function parse(text) {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("MCP release binding JSON missing or invalid.");
	}
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const [stage, runtime, platform] = process.argv.slice(2);
	try {
		const binding =
			stage === "dev"
				? parse(readFileSync(runtime, "utf8"))
				: parse(process.env.MCP_RELEASE_BINDINGS);
		const target =
			stage === "dev" ? parse(readFileSync(platform, "utf8")) : undefined;
		const validated = validateBinding(stage, binding, target);
		try {
			const env = { ...process.env };
			delete env.MCP_RELEASE_BINDINGS;
			execFileSync("cf", ["api", validated.api_url], { env, stdio: "ignore" });
			execFileSync("cf", ["auth"], {
				env: {
					...env,
					CF_USERNAME: validated.username,
					CF_PASSWORD: validated.password,
				},
				stdio: "ignore",
			});
		} catch {
			throw new Error(
				"Cloud Foundry login failed for the protected MCP space deployer.",
			);
		}
		appendFileSync(
			process.env.GITHUB_ENV,
			`MCP_CF_ORG_GUID=${validated.org_id}\nMCP_CF_SPACE_GUID=${validated.space_id}\n`,
		);
	} catch (error) {
		console.error(
			error instanceof Error && error.code === undefined
				? error.message
				: "Unable to read or use private MCP release inputs.",
		);
		process.exitCode = 1;
	}
}
