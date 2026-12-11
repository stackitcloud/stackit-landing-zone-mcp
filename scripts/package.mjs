import { execFileSync } from "node:child_process";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSource, loadSourceBundle, sourceFiles } from "../src/source.mjs";
import { isLicenseNotice, writeThirdPartyNotices } from "./package-notices.mjs";

const [checkout, destination, ref = "main"] = process.argv.slice(2);
if (!checkout || !destination)
	throw new Error(
		"Usage: node scripts/package.mjs CHECKOUT NEW_DIRECTORY [REF]",
	);
const repository = fileURLToPath(new URL("../", import.meta.url));
const source = resolve(checkout);
const target = resolve(destination);
const appPath = "landing-zone-configurator/app";
const app = join(source, appPath);
const git = (args, encoding) =>
	execFileSync("git", args, { cwd: source, encoding });
const npm = (cwd, ...args) =>
	execFileSync("npm", args, { cwd, stdio: "inherit" });
const revision = git(
	["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`],
	"utf8",
).trim();
const workspaceArgs = ["--workspace=@lzc/contracts", "--workspace=@lzc/domain"];

if (
	git(["rev-parse", "HEAD"], "utf8").trim() !== revision ||
	git(
		[
			"status",
			"--porcelain",
			"--untracked-files=no",
			"--",
			"src",
			"landing-zone-configurator",
		],
		"utf8",
	).trim()
) {
	throw new Error(
		"Build from a clean Accelerator checkout at the selected revision.",
	);
}
await mkdir(target);
// The pinned Configurator app declares Node 24 for its full workspace.
// MCP only installs and compiles its contracts and domain workspaces here.
npm(
	app,
	"ci",
	"--engine-strict=false",
	"--ignore-scripts",
	"--no-audit",
	...workspaceArgs,
	"--include-workspace-root",
);
npm(app, "run", "build:packages");
await loadSource(source, ref);

const bundledApp = join(target, "accelerator/app");
for (const name of ["contracts", "domain"]) {
	const relative = `packages/${name}`;
	await mkdir(join(bundledApp, relative), { recursive: true });
	await cp(join(app, relative, "dist"), join(bundledApp, relative, "dist"), {
		recursive: true,
	});
	await cp(
		join(app, relative, "package.json"),
		join(bundledApp, relative, "package.json"),
	);
}
for (const file of ["package.json", "package-lock.json"]) {
	await cp(join(app, file), join(bundledApp, file));
	await cp(join(repository, file), join(target, file));
}
const acceleratorNotices = new Set(["LICENSE"]);
for (const directory of ["", appPath, `${appPath}/packages/contracts`, `${appPath}/packages/domain`]) {
	const tree = directory ? `${revision}:${directory}` : revision;
	const entries = git(["ls-tree", "--format=%(objecttype) %(path)", tree], "utf8");
	for (const entry of entries.split("\n")) {
		const name = entry.slice("blob ".length);
		if (entry.startsWith("blob ") && isLicenseNotice(name))
			acceleratorNotices.add(directory ? `${directory}/${name}` : name);
	}
}
for (const path of new Set([...sourceFiles, ...acceleratorNotices])) {
	const output = join(target, "accelerator", path);
	await mkdir(dirname(output), { recursive: true });
	await writeFile(output, git(["show", `${revision}:${path}`]));
}
await writeFile(
	join(target, "accelerator/source.json"),
	`${JSON.stringify({ ref, revision })}\n`,
);
await cp(join(repository, "src"), join(target, "src"), { recursive: true });
await cp(join(repository, "LICENSE"), join(target, "LICENSE"));
await cp(
	join(repository, "scripts/start-local.sh"),
	join(target, "start-local.sh"),
);
await cp(
	join(repository, "deploy/cloud-foundry/README.md"),
	join(target, "README.md"),
);
npm(
	bundledApp,
	"ci",
	"--omit=dev",
	"--ignore-scripts",
	"--no-audit",
	...workspaceArgs,
);
npm(target, "ci", "--omit=dev", "--ignore-scripts", "--no-audit");
const nodeLicense = process.env.LZ_MCP_NODE_LICENSE;
if (nodeLicense) {
	await mkdir(join(target, "runtime"));
	await cp(process.execPath, join(target, "runtime/node"));
	await cp(nodeLicense, join(target, "runtime/LICENSE"));
}
await writeThirdPartyNotices(target, bundledApp, revision, [...acceleratorNotices]);
await loadSourceBundle(join(target, "accelerator"));
console.error(`Built MCP package using Accelerator ${ref} at ${revision}.`);
