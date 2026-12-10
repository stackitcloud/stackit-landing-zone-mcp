#!/bin/sh
set -eu
if [ "$#" -ne 2 ]; then
  echo 'Usage: deploy/cloud-foundry/push.sh dev|prod PACKAGE_DIRECTORY' >&2
  exit 2
fi
case "$1" in
  dev) organization=lzc-dev-mcp; domain=mcp-dev.landing-zone.runs.onstackit.cloud; instances=1 ;;
  prod) organization=lzc-prod-mcp; domain=mcp.landing-zone.runs.onstackit.cloud; instances=2 ;;
  *) echo 'Expected dev or prod.' >&2; exit 2 ;;
esac
bundle=$(CDPATH= cd -- "$2" && pwd)
manifest=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/manifest.yml
: "${MCP_OAUTH_ISSUER:?Set the environment OAuth issuer URL}"
: "${MCP_OAUTH_JWKS_URL:?Set the environment OAuth JWKS URL}"
: "${MCP_CF_ORG_GUID:?Set the dedicated Cloud Foundry organization GUID}"
: "${MCP_CF_SPACE_GUID:?Set the dedicated Cloud Foundry space GUID}"
test -x "$bundle/runtime/node"
test -f "$bundle/accelerator/source.json"
cf target -o "$organization" -s mcp
test "$(cf org "$organization" --guid)" = "$MCP_CF_ORG_GUID"
test "$(cf space mcp --guid)" = "$MCP_CF_SPACE_GUID"

cf push -f "$manifest" -p "$bundle" --strategy rolling \
  --var "INSTANCES=$instances" --var "MCP_DOMAIN=$domain" \
  --var "MCP_OAUTH_ISSUER=$MCP_OAUTH_ISSUER" --var "MCP_OAUTH_JWKS_URL=$MCP_OAUTH_JWKS_URL"

MCP_DEPLOY_ORIGIN="https://$domain" "$bundle/runtime/node" --input-type=module <<'JS'
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const origin = process.env.MCP_DEPLOY_ORIGIN;
const endpoint = `${origin}/mcp`;
const discovery = `${origin}/.well-known/oauth-protected-resource/mcp`;
const opts = () => ({ redirect: 'error', signal: AbortSignal.timeout(6000) });
const waitSeconds = Number(process.env.MCP_TLS_WAIT_SECONDS ?? 3600);
assert.ok(Number.isInteger(waitSeconds) && waitSeconds > 0, "Invalid MCP_TLS_WAIT_SECONDS");
const deadline = Date.now() + waitSeconds * 1000;
let ready = false;
do {
  ready = await fetch(`${origin}/healthz`, opts()).then((r) => r.ok, () => false);
  if (!ready) await new Promise((resolve) => setTimeout(resolve, 10000));
} while (!ready && Date.now() < deadline);
assert.ok(ready, 'CF route failed HTTPS readiness');
const metadata = await fetch(discovery, opts());
assert.equal(metadata.status, 200);
assert.equal((await metadata.json()).resource, endpoint);
const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
const request = () => ({ ...opts(), method: 'POST', headers, body });
const denied = await fetch(endpoint, request());
assert.equal(denied.status, 401);
assert.ok(denied.headers.get('www-authenticate')?.includes(discovery));
const tokenFile = process.env.MCP_SMOKE_TOKEN_FILE;
if (tokenFile) {
  headers.Authorization = `Bearer ${(await readFile(tokenFile, 'utf8')).trim()}`;
  const response = await fetch(endpoint, request());
  assert.equal(response.status, 200);
  const tools = (await response.json()).result.tools;
  assert.ok(tools.some(({ name }) => name === 'export_platform_tfvars'));
}
console.log(`MCP route verified with ${tokenFile ? 'authenticated tool discovery' : 'HTTPS and OAuth discovery'}.`);
JS
