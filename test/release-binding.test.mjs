import assert from "node:assert/strict";
import { test } from "node:test";
import { validateBinding } from "../deploy/cloud-foundry/release-binding.mjs";

const cf = "https://api.system.01.cf.eu01.stackit.cloud";
const org = "11111111-2222-4333-8444-555555555555";
const space = "99999999-2222-4333-8444-555555555555";
const prod = {
	schemaVersion: 1,
	environment: "lzc-prod",
	projectId: "b601468a-e897-4f74-8e10-ac4ab1e448af",
	origin: "https://mcp.landing-zone.runs.onstackit.cloud",
	api_url: cf,
	org_id: org,
	org_name: "lzc-prod-mcp",
	space_id: space,
	space_name: "mcp",
	username: "mcp-test-user",
	password: "test-only-password",
};

test("Prod accepts only the dedicated MCP project, origin and space binding", () => {
	assert.equal(validateBinding("prod", prod), prod);
	assert.throws(() =>
		validateBinding("prod", { ...prod, space_name: "configurator" }),
	);
	assert.throws(() => validateBinding("prod", { ...prod, org_id: space }));
	assert.throws(() => validateBinding("prod", { ...prod, runner: {} }));
	assert.throws(() =>
		validateBinding("prod", { ...prod, password: "invalid\nvalue" }),
	);
});

test("Dev checks operator platform and runtime state refer to the same MCP organization", () => {
	const dev = {
		...prod,
		environment: "lzc-dev",
		projectId: "7dbff805-6788-4d5d-88c0-a5212ac5e90f",
		origin: "https://mcp-dev.landing-zone.runs.onstackit.cloud",
		org_name: "lzc-dev-mcp",
	};
	const platform = {
		project_id: dev.projectId,
		org_id: org,
		org_name: dev.org_name,
		api_url: cf,
	};
	assert.equal(validateBinding("dev", dev, platform), dev);
	assert.throws(() => validateBinding("dev", dev));
	assert.throws(() =>
		validateBinding("dev", dev, { ...platform, org_id: space }),
	);
	assert.throws(() => validateBinding("prod", dev));
});
