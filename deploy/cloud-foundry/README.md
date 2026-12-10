# Run the STACKIT Landing Zone MCP server

## Local and offline

Extract the package and configure your MCP client to launch the absolute path to `start-local.sh` with stdio. The Linux x64 package includes Node.js. The portable package uses your locally installed Node.js 24 and runs with `node /absolute/path/to/package/src/server.mjs` on Windows. The package already contains the compiler, source snapshot and npm dependencies. Launch and export work offline. To keep prompts and configuration local as well, use a client with a locally running model.

For clients that connect over HTTP, run `LZ_MCP_HTTP_PORT=18767 ./start-local.sh` and point the client at `http://127.0.0.1:18767/mcp`. The local service defaults to loopback. `accelerator/source.json` records the snapshot commit. For a different branch, build a new package from a clean checkout at that ref.

## Cloud Foundry

| Stage | CF organization | Space | Host |
| --- | --- | --- | --- |
| Dev | `lzc-dev-mcp` | `mcp` | `mcp-dev.landing-zone.runs.onstackit.cloud` |
| Prod | `lzc-prod-mcp` | `mcp` | `mcp.landing-zone.runs.onstackit.cloud` |

Use the Linux x64 package for `cflinuxfs4`. The app uses the platform-provided `PORT`, exposes `/healthz` for CF readiness and serves Streamable HTTP at `/mcp`. The deployment script checks the target before it pushes and runs an HTTPS smoke check afterwards.

Configure an OAuth 2.1 issuer and public JWKS HTTPS URL for the environment. The issuer must mint JWT access tokens with the exact MCP URL as the audience and `landing-zone:configure` as a scope. It must support the client registration and authorization flow of the intended MCP clients. Discovery metadata is available on the MCP host. The server verifies tokens and has no access to the Configurator database or STACKIT deployment credentials.

The Configurator platform root provisions the dedicated organizations. Its production runtime root owns both CNAMEs in the existing DNS zone. After signing in as the dedicated organization manager, set `MCP_CF_ORG_GUID` from the protected platform output and run `deploy/cloud-foundry/configure-space.sh dev` or `... prod` once. It creates the `mcp` space, disables SSH, registers the private domain and returns the space GUID. Use a Space Developer for subsequent app pushes.

## GitHub Actions

The build uses the Accelerator commit in `deploy/accelerator.lock`, runs the integration tests, checks the packaged service without network access, and uploads the Linux and portable archives with SHA-256 checksums. The build job has no deployment environment or Cloud Foundry credentials.

Configure the two protected GitHub Environments `lzc-dev-mcp-release` and `lzc-prod-mcp-release`. Use each environment's own Cloud Foundry account with the Space Developer role in the dedicated `mcp` space.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `MCP_CF_USERNAME` | Space deployer username |
| Secret | `MCP_CF_PASSWORD` | Space deployer password |
| Variable | `MCP_CF_API_URL` | Cloud Foundry API URL for the environment |
| Variable | `MCP_CF_ORG_GUID` | Dedicated organization GUID from the Configurator platform output |
| Variable | `MCP_CF_SPACE_GUID` | Dedicated `mcp` space GUID from space setup |
| Variable | `MCP_OAUTH_ISSUER` | Environment's OAuth issuer HTTPS URL |
| Variable | `MCP_OAUTH_JWKS_URL` | Environment's access-token verifier JWKS HTTPS URL |

Under **Actions**, select **MCP Build and Release**, then **Run workflow** on `poc/configuration`, the current release branch. `build` produces the archives. `dev` deploys the build after the Dev environment approval. `dev-and-prod` verifies Dev first, then waits for Prod approval and deploys the same archive with the same checksum. The deploy job verifies HTTPS health, public OAuth discovery, and the rejection of unauthenticated MCP calls. For a separate authenticated release check, `push.sh` accepts a protected file containing a short-lived token via `MCP_SMOKE_TOKEN_FILE`.
