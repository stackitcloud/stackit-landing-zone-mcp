const discoveryMethods = new Set([
	"initialize",
	"notifications/initialized",
	"discover",
	"ping",
	"tools/list",
	"resources/list",
	"prompts/list",
]);

export function traceStdio(transport) {
	const start = transport.start.bind(transport);
	const send = transport.send.bind(transport);
	transport.start = () => {
		const { onmessage, onerror, onclose } = transport;
		transport.onmessage = (message) => {
			const method = discoveryMethods.has(message.method)
				? message.method
				: "other";
			const version = message.params?.protocolVersion;
			const suffix =
				method === "initialize" && /^\d{4}-\d{2}-\d{2}$/.test(version)
					? ` (${version})`
					: "";
			console.error(`MCP received ${method}${suffix}.`);
			onmessage?.(message);
		};
		transport.onerror = (error) => {
			console.error("MCP transport error.");
			onerror?.(error);
		};
		transport.onclose = () => {
			console.error("MCP transport closed.");
			onclose?.();
		};
		console.error("MCP stdio ready.");
		return start();
	};
	transport.send = async (message) => {
		await send(message);
		const code = message.error?.code;
		console.error(
			Number.isInteger(code) ? `MCP sent error ${code}.` : "MCP sent a message.",
		);
	};
}
