import { createServer } from "node:http";
import { once } from "node:events";
import { isIP } from "node:net";
import {
	hostHeaderValidation,
	localhostOriginValidation,
	toNodeHandler,
} from "@modelcontextprotocol/node";
import {
	createMcpHandler,
	isLegacyRequest,
	WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";

const maxRequestBodySize = 512 * 1024;

export async function startHttp(createMcpServer) {
	const host = process.env.LZ_MCP_HTTP_HOST ?? "127.0.0.1";
	const port = Number(process.env.LZ_MCP_HTTP_PORT);
	const path = process.env.LZ_MCP_HTTP_PATH ?? "/mcp";
	if (isIP(host) !== 4 || host === "0.0.0.0")
		throw new Error("Use an explicit IPv4 address for LZ_MCP_HTTP_HOST.");
	if (!Number.isInteger(port) || port < 0 || port > 65535)
		throw new Error("Invalid LZ_MCP_HTTP_PORT.");
	if (!/^\/(?:[A-Za-z0-9_-]+\/)*mcp$/.test(path))
		throw new Error("LZ_MCP_HTTP_PATH must end in /mcp.");

	const modern = createMcpHandler(createMcpServer, {
		legacy: "reject",
		responseMode: "json",
		maxRequestBodySize,
	});
	const handle = toNodeHandler(
		{
			async fetch(request) {
				if (
					!(await isLegacyRequest(request, undefined, { maxRequestBodySize }))
				) {
					return modern.fetch(request);
				}
				if (request.method !== "POST")
					return new Response(null, {
						status: 405,
						headers: { Allow: "POST" },
					});
				const server = createMcpServer();
				const transport = new WebStandardStreamableHTTPServerTransport({
					enableJsonResponse: true,
					maxRequestBodySize,
				});
				try {
					await server.connect(transport);
					return await transport.handleRequest(request);
				} finally {
					await server.close();
				}
			},
		},
		{ maxRequestBodySize },
	);

	const validateHost = hostHeaderValidation([host, "localhost"]);
	const validateOrigin = localhostOriginValidation();
	const listener = createServer(
		{ headersTimeout: 10000, requestTimeout: 15000 },
		(req, res) => {
			if (!validateHost(req, res) || !validateOrigin(req, res)) return;
			res.setHeader("Cache-Control", "no-store");
			if (req.url !== path) {
				res.writeHead(404).end();
				return;
			}
			void handle(req, res).catch(() => {
				if (!res.headersSent) res.writeHead(500).end();
				else res.destroy();
			});
		},
	);
	listener.listen(port, host);
	await once(listener, "listening");
	process.stderr.write(
		`MCP HTTP listening on ${host}:${listener.address().port}\n`,
	);
}
