# STACKIT Landing Zone MCP Server

The MCP server uses the Landing Zone Configurator compiler packages to validate and export native variables through MCP. It supports stdio and Streamable HTTP. The export endpoints return file contents and source provenance in their MCP response.

## Connect to the hosted MCP server

Add a remote MCP server in your AI client. Select **Streamable HTTP** and
enter this **production URL**.

```text
https://mcp.landing-zone.runs.onstackit.cloud/mcp
```

The hosted server works without a local installation. For local setup, see the options below.

## Gemini for macOS

With Git and Node.js 26.15.0 LTS (including npm) installed, clone this repository. Open **Local MCP** in Gemini for macOS and enter `STACKIT Landing Zone` as the name and `Select and configure STACKIT Landing Zones and export Terraform tfvars.` as the description. Use the launcher’s absolute path as the command:

```text
/Users/yourname/projects/stackit-landing-zone-mcp/start-mcp.sh
```

The first launch fetches the pinned Accelerator commit and prepares the compiler and dependencies. Later launches reuse the prepared files under `.build/local-mcp` and work offline. To prepare them before Gemini connects, run `/Users/yourname/projects/stackit-landing-zone-mcp/start-mcp.sh --prepare` once from Terminal. This also records the absolute Node executable for desktop sessions that use a different `PATH`.

If Gemini reports a generic connection error, temporarily append `--diagnose` to the command. The launcher writes startup and MCP handshake metadata to `.build/local-mcp/gemini-start.log`. The protocol trace omits request arguments and tool results.

## Run the server

Use Node.js 26.15.0 LTS with its bundled npm 11.21.3. Node.js 24 from 24.23.0 is also supported. Clone the [Accelerator](https://github.com/stackitcloud/stackit-landing-zone) next to this repository. For the reference run, put its local `main` branch at `8324198ce0694b9f91df48624e04f460e3bbd2ea`.

```sh
npm --prefix ../stackit-landing-zone/landing-zone-configurator/app ci \
  --engine-strict=false --ignore-scripts \
  --workspace=@lzc/contracts --workspace=@lzc/domain --include-workspace-root
npm --prefix ../stackit-landing-zone/landing-zone-configurator/app run build:packages
npm ci --ignore-scripts
LZ_ACCELERATOR_DIR=../stackit-landing-zone npm test
```

The reference Configurator workspace pins Node.js 24 for its full application. On Node.js 26, the first command allows the resulting `EBADENGINE` warning for this compiler-only install. Use the Configurator's own Node.js requirements when building its full application.

Configure a local MCP client to run `node /absolute/path/to/stackit-landing-zone-mcp/src/server.mjs`. Pass an absolute `LZ_ACCELERATOR_DIR` to the process. Use a trusted checkout and rebuild the upstream packages after switching refs. Set `LZ_ACCELERATOR_REF` to select another checked-out ref. The default is `main`. The process binds the selected ref to a commit on startup. It checks both native input files against the reference contracts. Changed contracts require requalification.

For a local Streamable HTTP test, set `LZ_MCP_HTTP_PORT=18767` and run the same command. The listener defaults to `127.0.0.1`; its endpoint is `http://127.0.0.1:18767/mcp`. The stateless transport sends JSON responses for both supported client generations. `LZ_MCP_HTTP_PATH` lets a test operator specify a dedicated endpoint path ending in `/mcp`. A temporary HTTPS proxy can forward that path to the loopback listener with a loopback Host header. Treat any private test URL as a credential. Use synthetic inputs and add proper authentication before shared or production use.

## Packaged runs and Cloud Foundry

`node scripts/package.mjs /path/to/clean/accelerator /new/output/directory [ref]` prepares an offline runtime. CI builds with Node.js 26.15.0 and its bundled npm 11.21.3. Set `LZ_MCP_NODE_LICENSE` to the license file matching the Node binary to include a redistributable runtime for the build platform. The selected checkout must be on the requested ref. The bundle records the exact source commit.

See the [local and Cloud Foundry instructions](deploy/cloud-foundry/README.md) for client setup and Dev/Prod access. The initial hosted release allows anonymous calls. The same service supports an OAuth-authenticated mode.

GitHub Actions builds both offline packages without deployment credentials. The manual release workflow uses the same checksummed Linux package for Dev and, when selected, Prod after successful Dev verification. See the [GitHub Environment setup](deploy/cloud-foundry/README.md#github-actions) for scoped Cloud Foundry credentials.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `landing_zone_knowledge` | Reads selected Configurator knowledge topics at the bound commit and links official provider and region documentation. |
| `find_platform_templates` | Filters available Platform presets by networking requirements and returns matching templates and evidence. |
| `platform_input_schema` | Looks up the public input contract and template example values from the Accelerator inventory. |
| `export_platform_tfvars` | Validates explicit top-level values and renders `platform.tfvars` for `src`. |
| `application_targets` | Filters Public and Corporate targets from a supplied Platform contract. |
| `export_application_tfvars` | Resolves a supplied Application template and Platform contract and renders `application.tfvars.json` for `src/application`. |

## Deploying a platform with OPNsense

When the exported configuration includes a firewall, `export_platform_tfvars`
returns a `firewallImage` hint alongside the file. Follow its setup link in
the matching Accelerator checkout. The [OPNsense repository](https://github.com/stackitcloud/stackit-landing-zone-opnsense)
publishes the signed release metadata. The Accelerator downloads the QCOW2
from STACKIT Object Storage on the machine running OpenTofu.

For a new deployment with the pinned Accelerator, run these commands from
`src/`. Run `select` once per deployment and reuse that lock with `prepare`
before both plan and apply. Keep the checkout and lock with the saved plan.

```sh
node ../bin/opnsense-image.mjs select ./opnsense.lock.json
node ../bin/opnsense-image.mjs prepare ./opnsense.lock.json
```

The MCP server only exports configuration. It never downloads the image or
runs OpenTofu. Existing firewalls retain their installed firmware.

## Verification scope

The tests use the MCP SDK to launch the server and call the tools. They derive expected values from the existing Configurator questions `editor-audit-complete`, `corporate-ipv4-explicit-proposal`, and `corporate-ipv4-automatic-proposal`, parse the Platform export as HCL, and compare the Application exports as JSON. They also check wrong targets, unknown fields, revision mismatches, and an incompatible native input contract. These scripted tests cover configuration and export. Natural-language tool selection needs a separate model run.

The reference smoke run also replayed the unchanged `editor-audit-complete` and `corporate-ipv4-automatic-proposal` questions through a local AI client. The prompts supplied synthetic inputs for the selected Platform and the existing Application template. The Platform export retained the requested retention, ACL and Object Lock settings. The Application export changed `/26` to `null` and preserved the other resolved values.

The [multi-chat Hub-and-Spoke acceptance scenario](test/scenarios/hub-and-spoke-multi-chat.de.json) specifies German user turns, expected checks, handoffs, and synthetic Platform and Application fixtures. It covers the target behavior and records current limitations. The standard test command does not replay the natural-language conversation.

The server supports configuration and export. Permanent hosting, catalog access for a specific STACKIT project, and the full Configurator Assistant and editor feature set remain outside this check. Application exports require a Platform contract and a Configurator-form template. The same source checkout supplies both compilers.

## License

The MCP is licensed under the [Apache License 2.0](LICENSE). Offline packages include a `THIRD_PARTY_NOTICES.md` inventory with links to the bundled license texts and notices.
