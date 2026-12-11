# Run the STACKIT Landing Zone MCP server

## Local and offline

Extract the package and configure your MCP client to launch the absolute path to `start-local.sh` with stdio. The Linux x64 package includes Node.js 26. The portable package uses your locally installed Node.js 26.x starting at 26.15.0 or 24.x starting at 24.23.0. On Windows, run `node /absolute/path/to/package/src/server.mjs`. The package already contains the compiler, source snapshot and npm dependencies. Launch and export work offline. To keep prompts and configuration local as well, use a client with a locally running model.

The package root contains `LICENSE` for the MCP and `THIRD_PARTY_NOTICES.md` for the accompanying license texts and notices.

### Gemini for macOS

In Gemini for macOS, select **Local MCP** when adding a custom connected app. Enter `STACKIT Landing Zone` as the name and `Select and configure STACKIT Landing Zones and export Terraform tfvars.` as the description. The command field takes the absolute path to the Node executable and the absolute path to `src/server.mjs` in the extracted portable package. Run `node -p 'process.execPath'` in Terminal to find the Node path. For example:

```text
/opt/homebrew/bin/node /Users/yourname/Downloads/stackit-landing-zone-mcp/src/server.mjs
```

The app starts the server over standard input and output. Run Node directly so the MCP process has exclusive use of standard output. The extracted package supplies its own Accelerator snapshot.

For clients that connect over HTTP, run `LZ_MCP_HTTP_PORT=18767 ./start-local.sh` and point the client at `http://127.0.0.1:18767/mcp`. The local service defaults to loopback. `accelerator/source.json` records the snapshot commit. For a different branch, build a new package from a clean checkout at that ref.

## Cloud Foundry

| Stage | CF organization | Space | Host |
| --- | --- | --- | --- |
| Dev | `lzc-dev-mcp` | `mcp` | `mcp-dev.landing-zone.runs.onstackit.cloud` |
| Prod | `lzc-prod-mcp` | `mcp` | `mcp.landing-zone.runs.onstackit.cloud` |

Use the Linux x64 package for `cflinuxfs4`. The app uses the platform-provided `PORT`, exposes `/healthz` for CF readiness and serves Streamable HTTP at `/mcp`. The deployment script checks the target before it pushes and runs an HTTPS smoke check afterwards.

The initial setting `MCP_AUTH_MODE=none` exposes the Dev and Prod `/mcp` endpoints anonymously over HTTPS. Anyone who can reach the endpoint can call its tools. This mode works without an OAuth registration or identity provider. The service compiles caller-provided configuration and has no access to the Configurator database or STACKIT deployment credentials.

To enable OAuth later, set `MCP_AUTH_MODE=oauth`, `MCP_OAUTH_ISSUER` and `MCP_OAUTH_JWKS_URL` in the protected GitHub Environment. The issuer must support the client registration and authorization flow of the intended MCP clients and mint JWT access tokens with the exact MCP URL as the audience and `landing-zone:configure` as a scope.

The Configurator operator pipeline provisions the dedicated organizations in its `platform` root. Apply that root before `runtime`, which provisions the `mcp` spaces, private domains and space-scoped release keys. Its production runtime owns both CNAMEs in the existing DNS zone.

## GitHub Actions

The build uses the Accelerator commit in `deploy/accelerator.lock`, runs the integration tests, checks the packaged service without network access, and uploads the Linux and portable archives with SHA-256 checksums. The build job has no deployment environment or Cloud Foundry credentials.

| GitHub Environment | Kind | Entries |
| --- | --- | --- |
| `lzc-dev-mcp-release` | Secrets | `LZC_WORKLOAD_ACCESS_KEY`, `LZC_WORKLOAD_SECRET_KEY`, `LZC_STATE_KEY_PLATFORM`, `LZC_STATE_KEY_RUNTIME` |
| `lzc-prod-mcp-release` | Secret | `MCP_RELEASE_BINDINGS` |
| Both, separately | Variable | `MCP_AUTH_MODE` defaults to `none`. |
| Environments with OAuth enabled | Variables | `MCP_OAUTH_ISSUER`, `MCP_OAUTH_JWKS_URL` |

Dev reads only the named `mcp_cf_target` and `mcp_release_binding` outputs from the two encrypted operator states in `lzc-dev-state-7dbff805`. It validates the Dev project, CF organization and space before logging in. Prod uses the dedicated `mcp_release_binding` runtime output as the value of `MCP_RELEASE_BINDINGS`. Transfer that output directly to the protected GitHub Environment using stdin or the GitHub secrets UI, outside chat and logs. It contains only the MCP API destination and space-scoped deployer. Prod uses no STACKIT service-account key or state keys. Keep the existing Configurator `LZC_RELEASE_BINDINGS` and customer access profiles separate from both MCP environments.

Under **Actions**, select **MCP Build and Release**, then **Run workflow** on `poc/configuration`, the current release branch. `build` produces the archives. `dev` deploys the build after the Dev environment approval. `dev-and-prod` verifies Dev first, then waits for Prod approval and deploys the same archive with the same checksum. The deploy job checks HTTPS health and calls a tool without a token in `none` mode. In `oauth` mode, it checks OAuth metadata and rejection of unauthenticated calls. For a separate authenticated release check, `push.sh` accepts a protected file containing a short-lived token via `MCP_SMOKE_TOKEN_FILE`.
