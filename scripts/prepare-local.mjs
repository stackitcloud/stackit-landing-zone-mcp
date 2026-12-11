import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const store = join(root, ".build/local-mcp");
const upstream = "https://github.com/stackitcloud/stackit-landing-zone.git";
const revision = (
	await readFile(join(root, "deploy/accelerator.lock"), "utf8")
).trim();
if (!/^[0-9a-f]{40}$/.test(revision))
	throw new Error("Invalid Accelerator commit in deploy/accelerator.lock.");

const source = await readdir(join(root, "src"), { recursive: true, withFileTypes: true });
const inputs = [
	"LICENSE",
	"deploy/cloud-foundry/README.md",
	"package.json",
	"package-lock.json",
	"scripts/package-notices.mjs",
	"scripts/package.mjs",
	"scripts/start-local.sh",
	...source.filter((entry) => entry.isFile()).map((entry) =>
		relative(root, join(entry.parentPath, entry.name)),
	),
].sort();
const fingerprint = createHash("sha256");
for (const input of inputs) {
	const digest = createHash("sha256").update(await readFile(join(root, input))).digest("hex");
	fingerprint.update(`${input}\0${digest}\n`);
}
const nodeMajor = process.versions.node.split(".")[0];
const bundle = join(
	store,
	`${fingerprint.digest("hex")}-${revision}-${process.platform}-${process.arch}-${nodeMajor}`,
);
await mkdir(store, { recursive: true });

if (!existsSync(bundle)) {
	console.error("Preparing the STACKIT Landing Zone MCP for this checkout.");
	const temporary = await mkdtemp(join(store, "prepare-"));
	try {
		const checkout = join(temporary, "accelerator");
		const prepared = join(temporary, "bundle");
		const run = (command, args, cwd) =>
			execFileSync(command, args, { cwd, stdio: ["ignore", 2, 2] });
		run("git", ["init", "--quiet", checkout], temporary);
		run("git", ["fetch", "--quiet", "--depth=1", upstream, revision], checkout);
		run("git", ["switch", "--quiet", "-c", "main", "FETCH_HEAD"], checkout);
		run(
			process.execPath,
			[join(root, "scripts/package.mjs"), checkout, prepared, "main"],
			root,
		);
		try {
			await rename(prepared, bundle);
		} catch (error) {
			// Another launch may have published the same complete package first.
			if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !existsSync(bundle))
				throw error;
		}
	} finally {
		await rm(temporary, { recursive: true, force: true });
	}
}

const nodePath = join(store, "node-path");
const executable = `${process.execPath}\n`;
if (!existsSync(nodePath) || (await readFile(nodePath, "utf8")) !== executable)
	await writeFile(nodePath, executable);
process.stdout.write(`${bundle}\n`);
