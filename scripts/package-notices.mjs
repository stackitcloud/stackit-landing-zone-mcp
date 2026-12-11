import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

const licenseName = /^(?:licen[cs]e|unlicense|copying)(?:$|[._-])/i;
const awsPackagesWithoutLicenseFile = new Set([
	"@aws-sdk/credential-provider-http",
	"@aws-sdk/credential-provider-login",
	"@aws-sdk/nested-clients",
]);

export const isLicenseNotice = (name) =>
	licenseName.test(name) || /^(?:notice|copyright|third[-_ ]party)/i.test(name);

async function installedPackages(root, workspace) {
	const lock = JSON.parse(
		await readFile(join(workspace, "node_modules/.package-lock.json"), "utf8"),
	);
	const rows = [];
	for (const [path, entry] of Object.entries(lock.packages)) {
		if (entry.link || !path.startsWith("node_modules/")) continue;
		const packageDir = join(workspace, path);
		const { name, version, license } = JSON.parse(
			await readFile(join(packageDir, "package.json"), "utf8"),
		);
		const files = (await readdir(packageDir, { withFileTypes: true }))
			.filter((file) => file.isFile() && isLicenseNotice(file.name))
			.map((file) => file.name)
			.sort();
		if (!files.some((file) => licenseName.test(file))) {
			if (license !== "Apache-2.0" || !awsPackagesWithoutLicenseFile.has(name))
				throw new Error(`Missing bundled license file for ${name}@${version}.`);
			// These AWS tarballs declare Apache-2.0 and omit the shared SDK text.
			await cp(
				join(workspace, "node_modules/@aws-sdk/client-s3/LICENSE"),
				join(packageDir, "LICENSE"),
			);
			files.unshift("LICENSE");
		}
		const links = files.map((name) => `[${name}](<${relative(root, join(packageDir, name))}>)`);
		rows.push(
			`| \`${name}@${version}\` | ${license ?? "See license text"} | ${links.join(", ")} |`,
		);
	}
	return rows.sort();
}

export async function writeThirdPartyNotices(root, acceleratorApp, revision, acceleratorNotices) {
	const tables = [];
	for (const [title, workspace] of [["MCP dependencies", root], ["Accelerator compiler dependencies", acceleratorApp]]) {
		tables.push(
			`## ${title}`,
			"",
			"| Package | License | Bundled terms and notices |",
			"| --- | --- | --- |",
			...(await installedPackages(root, workspace)),
			"",
		);
	}
	await writeFile(join(root, "THIRD_PARTY_NOTICES.md"), [
		"# Third-party notices",
		"",
		"The MCP's own code is covered by [LICENSE](LICENSE). The following components are distributed with their own license terms and notices.",
		"",
		"## STACKIT Landing Zone Accelerator",
		"",
		`This package includes a documentation and template snapshot and compiled \`@lzc/contracts\` and \`@lzc/domain\` workspaces from [Accelerator commit ${revision}](https://github.com/stackitcloud/stackit-landing-zone/tree/${revision}).`,
		"",
		...acceleratorNotices.sort().map((path) => `- [${path}](<accelerator/${path}>)`),
		"",
		...tables,
		"## Node.js",
		"",
		"The Linux x64 package includes the Node.js runtime and its license and third-party notices in `runtime/LICENSE`. The portable ZIP uses the user's installed Node.js.",
		"",
	].join("\n"));
}
