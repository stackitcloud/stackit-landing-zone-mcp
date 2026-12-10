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
	for (const [path, expected] of Object.entries(nativeInputs)) {
		const bytes = await readFile(join(root, path));
		const actual = createHash("sha1")
			.update(`blob ${bytes.length}\0`)
			.update(bytes)
			.digest("hex");
		if (actual !== expected)
			throw new Error(`Unqualified Accelerator input contract: ${path}`);
	}
	const app = join(root, "landing-zone-configurator/app");
	const domain = await import(
		pathToFileURL(join(app, "packages/domain/dist/index.js")).href
	);
	const docs = [
		"audit-logs",
		"dns-zones",
		"devops-git",
		"project-templates",
		"sna",
		"observability",
	];
	const directoryPath = "landing-zone-configurator/docs/assistant-knowledge";
	const readTracked = (path) =>
		execFileSync("git", ["show", `${revision}:${path}`], {
			cwd: root,
			encoding: "utf8",
		});
	return { domain, ref, revision, docs, directoryPath, readTracked };
}
