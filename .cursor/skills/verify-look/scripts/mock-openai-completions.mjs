#!/usr/bin/env node
/**
 * Tiny OpenAI-compatible chat.completions mock for verify-look first-message proofs.
 * Not a real credential — disposable fixture only. Writes {port,pid} JSON to --state-file.
 */
import { createServer } from "node:http";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const REPLY = process.env.VERIFY_MOCK_REPLY || "verify-look first-message ok";
const stateFile = process.argv.includes("--state-file")
	? process.argv[process.argv.indexOf("--state-file") + 1]
	: null;
const fixedPort = process.argv.includes("--port")
	? Number(process.argv[process.argv.indexOf("--port") + 1])
	: 0;

function sseChunk(delta, finish = null) {
	return `data: ${JSON.stringify({
		id: "chatcmpl-verify",
		object: "chat.completion.chunk",
		created: Math.floor(Date.now() / 1000),
		model: "verify-1",
		choices: [{ index: 0, delta, finish_reason: finish }],
	})}\n\n`;
}

function jsonCompletion() {
	return JSON.stringify({
		id: "chatcmpl-verify",
		object: "chat.completion",
		created: Math.floor(Date.now() / 1000),
		model: "verify-1",
		choices: [
			{
				index: 0,
				message: { role: "assistant", content: REPLY },
				finish_reason: "stop",
			},
		],
		usage: { prompt_tokens: 1, completion_tokens: 4, total_tokens: 5 },
	});
}

const server = createServer(async (req, res) => {
	const url = req.url || "";
	if (req.method === "GET" && (url === "/health" || url === "/v1/health")) {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ ok: true }));
		return;
	}
	if (req.method === "POST" && url.includes("/chat/completions")) {
		const chunks = [];
		for await (const c of req) chunks.push(c);
		let body = {};
		try {
			body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
		} catch {
			/* ignore */
		}
		if (body.stream) {
			res.writeHead(200, {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
			});
			res.write(sseChunk({ role: "assistant", content: "" }));
			res.write(sseChunk({ content: REPLY }));
			res.write(sseChunk({}, "stop"));
			res.write("data: [DONE]\n\n");
			res.end();
			return;
		}
		res.writeHead(200, { "content-type": "application/json" });
		res.end(jsonCompletion());
		return;
	}
	res.writeHead(404, { "content-type": "application/json" });
	res.end(JSON.stringify({ error: { message: `no route ${req.method} ${url}` } }));
});

server.listen(fixedPort, "127.0.0.1", () => {
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : fixedPort;
	const info = { ok: true, port, pid: process.pid, baseUrl: `http://127.0.0.1:${port}/v1`, reply: REPLY };
	if (stateFile) {
		mkdirSync(dirname(stateFile), { recursive: true });
		writeFileSync(stateFile, JSON.stringify(info, null, 2));
	}
	console.log(JSON.stringify(info));
});

process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
