import { createServer } from "node:http";
import { once } from "node:events";
import { isIP } from "node:net";
import {
	hostHeaderValidation,
	originValidation,
	toNodeHandler,
} from "@modelcontextprotocol/node";
import {
	createMcpHandler,
	isLegacyRequest,
	WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify } from "jose";

const maxRequestBodySize = 512 * 1024;

export async function startHttp(createMcpServer) {
	const hosted = Boolean(process.env.PORT);
	const host = hosted
		? "0.0.0.0"
		: (process.env.LZ_MCP_HTTP_HOST ?? "127.0.0.1");
	const port = Number(process.env.PORT ?? process.env.LZ_MCP_HTTP_PORT);
	const path = process.env.LZ_MCP_HTTP_PATH ?? "/mcp";
	if (isIP(host) !== 4 || (!hosted && host === "0.0.0.0"))
		throw new Error("Use an explicit IPv4 address for LZ_MCP_HTTP_HOST.");
	if (!Number.isInteger(port) || port < 0 || port > 65535)
		throw new Error("Invalid LZ_MCP_HTTP_PORT.");
	if (!/^\/(?:[A-Za-z0-9_-]+\/)*mcp$/.test(path))
		throw new Error("LZ_MCP_HTTP_PATH must end in /mcp.");
	const publicOrigin = hosted
		? httpsUrl(process.env.LZ_MCP_PUBLIC_ORIGIN, "LZ_MCP_PUBLIC_ORIGIN")
		: null;
	if (publicOrigin && publicOrigin.pathname !== "/")
		throw new Error("LZ_MCP_PUBLIC_ORIGIN must be an origin.");
	const authMode = process.env.LZ_MCP_AUTH_MODE ?? "oauth";
	if (hosted && authMode !== "none" && authMode !== "oauth")
		throw new Error("LZ_MCP_AUTH_MODE must be none or oauth.");
	const authorization =
		publicOrigin && authMode === "oauth"
			? configureAuthorization(
					publicOrigin,
					new URL(path, publicOrigin).href,
					path,
				)
			: null;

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

	const validateHost = hostHeaderValidation(
		publicOrigin ? [publicOrigin.hostname] : [host, "localhost"],
	);
	const validateOrigin = originValidation(
		publicOrigin ? [publicOrigin.hostname] : ["localhost", "127.0.0.1"],
	);
	const listener = createServer(
		{ headersTimeout: 10000, requestTimeout: 15000 },
		(req, res) => {
			if (req.method === "GET" && req.url === "/healthz") {
				res.writeHead(200, { "Content-Type": "text/plain" }).end("ok\n");
				return;
			}
			if (!validateHost(req, res) || !validateOrigin(req, res)) return;
			res.setHeader("Cache-Control", "no-store");
			if (
				authorization &&
				req.method === "GET" &&
				req.url === authorization.metadataPath
			) {
				res
					.writeHead(200, { "Content-Type": "application/json" })
					.end(authorization.metadata);
				return;
			}
			if (req.url !== path) {
				res.writeHead(404).end();
				return;
			}
			void (async () => {
				if (authorization && !(await authorization.allow(req, res))) return;
				await handle(req, res);
			})().catch(() => {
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

function httpsUrl(value, name) {
	const url = value ? URL.parse(value) : null;
	if (
		!url ||
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	) {
		throw new Error(
			`${name} must be an HTTPS URL without credentials, query, or fragment.`,
		);
	}
	return url;
}

function configureAuthorization(origin, resource, path) {
	const issuer = process.env.LZ_MCP_OAUTH_ISSUER;
	httpsUrl(issuer, "LZ_MCP_OAUTH_ISSUER");
	const jwks = createRemoteJWKSet(
		httpsUrl(process.env.LZ_MCP_OAUTH_JWKS_URL, "LZ_MCP_OAUTH_JWKS_URL"),
	);
	const scope = "landing-zone:configure";
	const metadataPath = `/.well-known/oauth-protected-resource${path}`;
	const challenge = `Bearer resource_metadata="${new URL(metadataPath, origin).href}", scope="${scope}"`;
	return {
		metadataPath,
		metadata: JSON.stringify({
			resource,
			authorization_servers: [issuer],
			scopes_supported: [scope],
			bearer_methods_supported: ["header"],
		}),
		async allow(req, res) {
			const match = req.headers.authorization?.match(/^Bearer ([^\s]+)$/i);
			if (match) {
				try {
					const { payload } = await jwtVerify(match[1], jwks, {
						issuer,
						audience: resource,
						requiredClaims: ["exp"],
						algorithms: ["RS256", "ES256", "PS256", "EdDSA"],
					});
					if (
						typeof payload.scope === "string" &&
						payload.scope.split(/\s+/).includes(scope)
					)
						return true;
					res
						.writeHead(403, {
							"WWW-Authenticate": `${challenge}, error="insufficient_scope"`,
						})
						.end();
					return false;
				} catch {
					res
						.writeHead(401, {
							"WWW-Authenticate": `${challenge}, error="invalid_token"`,
						})
						.end();
					return false;
				}
			}
			res.writeHead(401, { "WWW-Authenticate": challenge }).end();
			return false;
		},
	};
}
