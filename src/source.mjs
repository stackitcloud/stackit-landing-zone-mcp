import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Native input contracts reviewed for this prototype. Requalify before updating.
const nativeInputs = {
	"src/variables.tf": "650bc04077b25146356e18f2e88e440f36b6981e",
	"src/application/variables.tf": "142fcd982517f7ae3a71a895bfdf6b0f8bb099f6",
};

const docs = [
	"audit-logs",
	"dns-zones",
	"devops-git",
	"firewall-infrastructure",
	"governance-folders",
	"identity-foundations",
	"project-templates",
	"sandbox-projects",
	"sna",
	"observability",
	"vpn",
];
const directoryPath = "landing-zone-configurator/docs/assistant-knowledge";

export const sourceFiles = [
	...Object.keys(nativeInputs),
	"README.md",
	"README.de.md",
	"LICENSE",
	...docs.flatMap((topic) =>
		[".md", ".de.md"].map((suffix) => `${directoryPath}/${topic}${suffix}`),
	),
];

async function validateNativeInputs(root) {
	for (const [path, expected] of Object.entries(nativeInputs)) {
		const bytes = await readFile(join(root, path));
		const actual = createHash("sha1")
			.update(`blob ${bytes.length}\0`)
			.update(bytes)
			.digest("hex");
		if (actual !== expected)
			throw new Error(`Unqualified Accelerator input contract: ${path}`);
	}
}

export async function loadSourceBundle(directory) {
	const root = resolve(directory);
	const { ref, revision } = JSON.parse(
		await readFile(join(root, "source.json"), "utf8"),
	);
	if (
		typeof ref !== "string" ||
		!ref ||
		typeof revision !== "string" ||
		!/^[a-f0-9]{40}$/.test(revision)
	) {
		throw new Error("Invalid Accelerator bundle provenance.");
	}
	await validateNativeInputs(root);
	const contents = new Map(
		await Promise.all(
			sourceFiles.map(async (path) => [
				path,
				await readFile(join(root, path), "utf8"),
			]),
		),
	);
	const domain = await import(
		pathToFileURL(join(root, "app/packages/domain/dist/index.js")).href
	);
	return {
		domain,
		ref,
		revision,
		docs,
		directoryPath,
		readTracked(path) {
			if (!contents.has(path))
				throw new Error("Unknown Accelerator documentation path.");
			return contents.get(path);
		},
	};
}

export async function loadSource(directory, ref = "main") {
	if (!directory)
		throw new Error("Set LZ_ACCELERATOR_DIR to a built Accelerator checkout.");
	const root = resolve(directory);
	const git = (...args) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const revision = git(
		"rev-parse",
		"--verify",
		"--end-of-options",
		`${ref}^{commit}`,
	);
	if (revision !== git("rev-parse", "HEAD")) {
		throw new Error(
			`The checkout must be at the selected ref ${ref} (${revision}).`,
		);
	}
	if (
		git(
			"status",
			"--porcelain",
			"--untracked-files=no",
			"--",
			"src",
			"landing-zone-configurator",
		)
	) {
		throw new Error(
			"Commit tracked Accelerator changes before qualifying this source.",
		);
	}
	await validateNativeInputs(root);
	const app = join(root, "landing-zone-configurator/app");
	const domain = await import(
		pathToFileURL(join(app, "packages/domain/dist/index.js")).href
	);
	const readTracked = (path) =>
		execFileSync("git", ["show", `${revision}:${path}`], {
			cwd: root,
			encoding: "utf8",
		});
	return { domain, ref, revision, docs, directoryPath, readTracked };
}
