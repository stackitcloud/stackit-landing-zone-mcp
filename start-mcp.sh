#!/bin/sh
set -eu

case "$#:$*" in
  0:|1:--prepare|1:--diagnose) ;;
  *) echo 'Usage: start-mcp.sh [--prepare|--diagnose]' >&2; exit 2 ;;
esac

root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "${1:-}" = --diagnose ]; then
  umask 077
  mkdir -p "$root/.build/local-mcp"
  exec 2>"$root/.build/local-mcp/gemini-start.log"
  echo 'Launcher started.' >&2
  export LZ_MCP_TRACE_STDIO=1
fi
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
node=${LZ_MCP_NODE:-}
if [ -z "$node" ] && [ -f "$root/.build/local-mcp/node-path" ]; then
  node=$(cat "$root/.build/local-mcp/node-path")
fi
if [ -z "$node" ] || [ ! -x "$node" ]; then
  node=$(command -v node) || {
    echo 'Node.js 26.15+ or 24.23+ is required. Run start-mcp.sh --prepare from a Terminal where node is available.' >&2
    exit 1
  }
fi
export PATH="$(dirname -- "$node"):$PATH"

if [ "${1:-}" = --prepare ]; then
  "$node" "$root/scripts/prepare-local.mjs" >/dev/null
  echo 'STACKIT Landing Zone MCP is ready.' >&2
  exit 0
fi

bundle=$("$node" "$root/scripts/prepare-local.mjs")
if [ "${1:-}" = --diagnose ]; then
  echo 'Local package ready. Starting the MCP server.' >&2
fi
unset PORT LZ_MCP_HTTP_PORT LZ_ACCELERATOR_DIR
exec "$node" "$bundle/src/server.mjs"
