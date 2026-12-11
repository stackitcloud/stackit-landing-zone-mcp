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
export MCP_AUTH_MODE="${MCP_AUTH_MODE:-none}"
case "$MCP_AUTH_MODE" in
  none) MCP_OAUTH_ISSUER=; MCP_OAUTH_JWKS_URL= ;;
  oauth)
    : "${MCP_OAUTH_ISSUER:?Set the environment OAuth issuer URL}"
    : "${MCP_OAUTH_JWKS_URL:?Set the environment OAuth JWKS URL}"
    ;;
  *) echo 'MCP_AUTH_MODE must be none or oauth.' >&2; exit 2 ;;
esac
: "${MCP_CF_ORG_GUID:?Set the dedicated Cloud Foundry organization GUID}"
: "${MCP_CF_SPACE_GUID:?Set the dedicated Cloud Foundry space GUID}"
test -x "$bundle/runtime/node"
test -f "$bundle/accelerator/source.json"
cf target -o "$organization" -s mcp
test "$(cf org "$organization" --guid)" = "$MCP_CF_ORG_GUID"
test "$(cf space mcp --guid)" = "$MCP_CF_SPACE_GUID"

vars_file=$(mktemp)
trap 'rm -f -- "$vars_file"' EXIT
INSTANCES="$instances" MCP_DOMAIN="$domain" MCP_OAUTH_ISSUER="$MCP_OAUTH_ISSUER" \
  MCP_OAUTH_JWKS_URL="$MCP_OAUTH_JWKS_URL" "$bundle/runtime/node" --input-type=module > "$vars_file" <<'JS'
const { INSTANCES, MCP_DOMAIN, MCP_AUTH_MODE, MCP_OAUTH_ISSUER, MCP_OAUTH_JWKS_URL } = process.env;
console.log(JSON.stringify({ INSTANCES: Number(INSTANCES), MCP_DOMAIN, MCP_AUTH_MODE, MCP_OAUTH_ISSUER, MCP_OAUTH_JWKS_URL }));
JS
cf push -f "$manifest" -p "$bundle" --strategy rolling --vars-file "$vars_file"

MCP_DEPLOY_ORIGIN="https://$domain" "$bundle/runtime/node" --input-type=module <<'JS'
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const origin = process.env.MCP_DEPLOY_ORIGIN;
const endpoint = `${origin}/mcp`;
const discovery = `${origin}/.well-known/oauth-protected-resource/mcp`;
const opts = () => ({ redirect: 'error', signal: AbortSignal.timeout(6000) });
const waitSeconds = Number(process.env.MCP_TLS_WAIT_SECONDS ?? 7200);
assert.ok(Number.isInteger(waitSeconds) && waitSeconds > 0, "Invalid MCP_TLS_WAIT_SECONDS");
const deadline = Date.now() + waitSeconds * 1000;
let ready = false;
let lastFailure;
do {
  try {
    const response = await fetch(`${origin}/healthz`, opts());
    ready = response.ok;
    lastFailure = `HTTP ${response.status}`;
    await response.body?.cancel();
  } catch (error) {
    lastFailure = error.cause?.code ?? error.name;
  }
  if (!ready) await new Promise((resolve) => setTimeout(resolve, 10000));
} while (!ready && Date.now() < deadline);
assert.ok(ready, `CF route failed HTTPS readiness after ${waitSeconds}s (${lastFailure})`);
const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
const request = (method, params = {}) => fetch(endpoint, {
  ...opts(), method: 'POST', headers,
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
});
async function listTools() {
  const response = await request('tools/list');
  assert.equal(response.status, 200);
  const tools = (await response.json()).result.tools;
  assert.ok(tools.some(({ name }) => name === 'export_platform_tfvars'));
}
if (process.env.MCP_AUTH_MODE === 'none') {
  await listTools();
  const response = await request('tools/call', { name: 'find_platform_templates', arguments: { centralNetwork: false } });
  assert.equal(response.status, 200);
  assert.ok((await response.json()).result.structuredContent.matches.some(({ id }) => id === 'standalone'));
  console.log('HTTPS MCP tool discovery and invocation verified without credentials.');
} else {
  const metadata = await fetch(discovery, opts());
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, endpoint);
  const denied = await request('tools/list');
  assert.equal(denied.status, 401);
  assert.ok(denied.headers.get('www-authenticate')?.includes(discovery));
  const tokenFile = process.env.MCP_SMOKE_TOKEN_FILE;
  if (tokenFile) {
    headers.Authorization = `Bearer ${(await readFile(tokenFile, 'utf8')).trim()}`;
    await listTools();
  }
  console.log(`MCP route verified with ${tokenFile ? 'authenticated tool discovery' : 'HTTPS and OAuth discovery'}.`);
}
JS
