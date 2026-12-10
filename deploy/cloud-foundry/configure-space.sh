#!/bin/sh
set -eu
case "${1:-}" in
  dev) organization=lzc-dev-mcp; domain=mcp-dev.landing-zone.runs.onstackit.cloud ;;
  prod) organization=lzc-prod-mcp; domain=mcp.landing-zone.runs.onstackit.cloud ;;
  *) echo 'Usage: deploy/cloud-foundry/configure-space.sh dev|prod' >&2; exit 2 ;;
esac
: "${MCP_CF_ORG_GUID:?Set the dedicated Cloud Foundry organization GUID}"
cf target -o "$organization"
test "$(cf org "$organization" --guid)" = "$MCP_CF_ORG_GUID"
if ! cf space mcp --guid >/dev/null 2>&1; then
  cf create-space mcp -o "$organization"
fi
cf target -o "$organization" -s mcp
cf disable-ssh mcp
find_domain() {
  cf curl "/v3/domains?names=$domain" | jq -er --arg name "$domain" --arg org "$MCP_CF_ORG_GUID" '
    [.resources[] | select(.name == $name)] | if length == 0 then "missing"
    elif length == 1 and .[0].relationships.organization.data.guid == $org then "owned"
    else error("Domain exists outside the dedicated MCP organization") end'
}
case "$(find_domain)" in
  owned) ;;
  missing) cf create-private-domain "$organization" "$domain" ;;
  *) exit 1 ;;
esac
test "$(find_domain)" = owned
cf space mcp --guid
