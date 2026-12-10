#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${RUNNER_TEMP:?}" "${LZC_WORKLOAD_ACCESS_KEY:?}" "${LZC_WORKLOAD_SECRET_KEY:?}" "${LZC_STATE_KEY_PLATFORM:?}" "${LZC_STATE_KEY_RUNTIME:?}"
private="$RUNNER_TEMP/mcp-dev-state"
mkdir -m 0700 "$private"
trap 'rm -rf -- "$private"' EXIT
export AWS_ACCESS_KEY_ID="$LZC_WORKLOAD_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$LZC_WORKLOAD_SECRET_KEY"
for root in platform runtime; do
  case "$root" in
    platform) export MCP_STATE_PASSPHRASE="$LZC_STATE_KEY_PLATFORM"; output=mcp_cf_target ;;
    runtime) export MCP_STATE_PASSPHRASE="$LZC_STATE_KEY_RUNTIME"; output=mcp_release_binding ;;
  esac
  directory="$private/$root"
  mkdir -m 0700 "$directory"
  cat > "$directory/terraform.tf" <<'HCL'
terraform {
  required_version = "= 1.12.6"
  backend "s3" {}
  encryption {
    key_provider "pbkdf2" "state" {}
    method "aes_gcm" "state" {
      keys = key_provider.pbkdf2.state
    }
    state {
      method   = method.aes_gcm.state
      enforced = true
    }
  }
}
HCL
  cat > "$directory/backend.hcl" <<HCL
bucket                      = "lzc-dev-state-7dbff805"
key                         = "configurator/lzc-dev/$root/terraform.tfstate"
region                      = "eu01"
endpoints                   = { s3 = "https://object.storage.eu01.onstackit.cloud" }
use_path_style              = true
use_lockfile                = true
skip_credentials_validation = true
skip_region_validation      = true
skip_requesting_account_id  = true
skip_metadata_api_check     = true
skip_s3_checksum            = true
HCL
  TF_ENCRYPTION=$(node --input-type=module -e 'const passphrase=process.env.MCP_STATE_PASSPHRASE.trim(); if(passphrase.length<32) process.exit(1); process.stdout.write(JSON.stringify({key_provider:{pbkdf2:{state:{passphrase}}}}))')
  export TF_ENCRYPTION
  if ! tofu -chdir="$directory" init -input=false -no-color -backend-config=backend.hcl >"$directory/init.log" 2>&1 ||
     ! tofu -chdir="$directory" output -json "$output" >"$private/$root.json" 2>"$directory/output.log"; then
    echo "Cannot read the named MCP binding output from the protected Dev $root state." >&2
    exit 1
  fi
done
unset TF_ENCRYPTION MCP_STATE_PASSPHRASE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY LZC_WORKLOAD_ACCESS_KEY LZC_WORKLOAD_SECRET_KEY LZC_STATE_KEY_PLATFORM LZC_STATE_KEY_RUNTIME
node deploy/cloud-foundry/release-binding.mjs dev "$private/runtime.json" "$private/platform.json"
