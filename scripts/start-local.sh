#!/bin/sh
set -eu
bundle=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
node=node
if [ -x "$bundle/runtime/node" ]; then
  node="$bundle/runtime/node"
fi
exec "$node" "$bundle/src/server.mjs" "$@"
