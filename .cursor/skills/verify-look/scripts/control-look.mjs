#!/usr/bin/env node
/**
 * control-look — launch / doctor / CDP drive / cleanup for verify-look.
 * Pure Node (no Playwright). Talks to Electron via --remote-debugging-port.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, openSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const SKILL_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(SKILL_ROOT, "../../..");
const STATE_PATH = join(SKILL_ROOT, "artifacts", "runs", "active-run.json");
const DEFAULT_CDP = 9222;
const VITE_PORT = 5174;

function usage() {
	console.log(`usage:
  control-look launch [--run-id <id>] [--cdp-port <port>] [--look-home <dir>]
  control-look doctor
  control-look cdp <method> [paramsJson]
  control-look eval <jsExpression>
  control-look ax-tree [--path <file>]
  control-look screenshot [--path <file>]
  control-look click-aria --name <accessibleName>
  control-look wait-ready [--name <accessibleName>] [--timeout ms]
  control-look cleanup
`);
}

function loadState() {
	if (!existsSync(STATE_PATH)) throw new Error(`no active run at ${STATE_PATH}; run launch first`);
	return JSON.parse(readFileSync(STATE_PATH, "utf8"));
}

function saveState(state) {
	mkdirSync(join(SKILL_ROOT, "artifacts", "runs"), { recursive: true });
	writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

async function waitHttp(url, { timeoutMs = 90_000, ok = (r) => r.ok } = {}) {
	const start = Date.now();
	let lastErr;
	while (Date.now() - start < timeoutMs) {
		try {
			const res = await fetch(url);
			if (ok(res)) return res;
			lastErr = new Error(`HTTP ${res.status} for ${url}`);
		} catch (err) {
			lastErr = err;
		}
		await sleep(500);
	}
	throw new Error(`timeout waiting for ${url}: ${lastErr}`);
}

async function cdpHttp(port, path = "/json/version") {
	const res = await fetch(`http://127.0.0.1:${port}${path}`);
	if (!res.ok) throw new Error(`CDP ${path} → ${res.status}`);
	return res.json();
}

async function listPages(port) {
	const targets = await cdpHttp(port, "/json/list");
	return targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
}

function pickRendererPage(pages) {
	const appPages = pages.filter((p) => {
		const url = p.url || "";
		return !url.startsWith("devtools://") && !url.startsWith("chrome-extension://");
	});
	const preferred = appPages.find((p) => urlIncludesVite(p.url));
	return preferred || appPages[0] || pages[0];
}

function urlIncludesVite(url = "") {
	return url.includes(`localhost:${VITE_PORT}`) || url.includes(`127.0.0.1:${VITE_PORT}`);
}

function axName(node) {
	if (!node) return "";
	const n = node.name;
	if (typeof n === "string") return n;
	if (n && typeof n.value === "string") return n.value;
	return "";
}

async function withCdpSession(port, fn) {
	const pages = await listPages(port);
	if (!pages.length) throw new Error("no CDP page targets (is Electron up?)");
	const page = pickRendererPage(pages);
	const wsUrl = page.webSocketDebuggerUrl;
	const WS = globalThis.WebSocket;
	if (!WS) throw new Error("No WebSocket implementation; need Node >= 22");

	const ws = new WS(wsUrl);
	await new Promise((resolve, reject) => {
		ws.addEventListener("open", () => resolve());
		ws.addEventListener("error", (err) => reject(err));
	});

	let nextId = 1;
	const pending = new Map();
	const onMessage = (ev) => {
		const data = typeof ev.data === "string" ? ev.data : ev.data.toString();
		const msg = JSON.parse(data);
		if (msg.id && pending.has(msg.id)) {
			const { resolve, reject } = pending.get(msg.id);
			pending.delete(msg.id);
			if (msg.error) reject(new Error(JSON.stringify(msg.error)));
			else resolve(msg.result);
		}
	};
	ws.addEventListener("message", onMessage);

	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const id = nextId++;
			pending.set(id, { resolve, reject });
			ws.send(JSON.stringify({ id, method, params }));
		});

	try {
		return await fn({ send, page });
	} finally {
		ws.close?.();
	}
}

async function cmdLaunch(args) {
	const runId = argValue(args, "--run-id") || `run-${Date.now()}`;
	const cdpPort = Number(argValue(args, "--cdp-port") || DEFAULT_CDP);
	const lookHome =
		argValue(args, "--look-home") || join(SKILL_ROOT, "artifacts", "runs", runId, "look-home");
	const evidenceDir = join(SKILL_ROOT, "artifacts", "runs", runId, "evidence");
	mkdirSync(lookHome, { recursive: true });
	mkdirSync(evidenceDir, { recursive: true });
	mkdirSync(join(SKILL_ROOT, "artifacts", "runs"), { recursive: true });

	if (existsSync(STATE_PATH)) {
		throw new Error(`active run already exists at ${STATE_PATH}; run cleanup first`);
	}

	// Refuse to drive a non-disposable shared home
	if (lookHome === join(process.env.HOME || "", ".look") || lookHome === join(process.env.HOME || "", ".look-dev")) {
		throw new Error("refusing to use ~/.look or ~/.look-dev; pass a disposable --look-home");
	}

	const logPath = join(SKILL_ROOT, "artifacts", "runs", runId, "launch.log");
	const logFd = openSync(logPath, "a");

	const env = {
		...process.env,
		LOOK_HOME: lookHome,
		SANDBOX_GPU_WORKAROUND: process.env.SANDBOX_GPU_WORKAROUND || "1",
		ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
	};
	// Ensure Vite does not inherit a production Supabase gate unless the operator set one.
	// Leave VITE_* as-is if already present so real configs still work.

	// Bind IPv4 explicitly: default Vite "localhost" can be ::1-only, while
	// Electron and this harness use 127.0.0.1 (and application.ts loads :5174).
	const vite = spawn(
		"npm",
		["run", "dev:renderer", "--workspace=@look/electron", "--", "--host", "127.0.0.1", "--port", String(VITE_PORT), "--strictPort"],
		{
			cwd: REPO_ROOT,
			env,
			stdio: ["ignore", logFd, logFd],
			detached: true,
		},
	);
	vite.unref();

	await waitHttp(`http://127.0.0.1:${VITE_PORT}/`, { timeoutMs: 120_000 });

	// Build main if missing
	const mainEntry = join(REPO_ROOT, "apps/electron/dist/src/main/index.js");
	if (!existsSync(mainEntry)) {
		const build = spawn("npm", ["run", "build:main", "--workspace=@look/electron"], {
			cwd: REPO_ROOT,
			env,
			stdio: ["ignore", logFd, logFd],
		});
		const code = await new Promise((resolve) => build.on("exit", resolve));
		if (code !== 0) throw new Error(`build:main failed with ${code}; see ${logPath}`);
	}

	const electronBin = join(REPO_ROOT, "node_modules/.bin/electron");
	// Chromium switches MUST precede the app entry or Electron treats them as app argv.
	const electronArgs = [
		`--remote-debugging-port=${cdpPort}`,
		"--disable-dev-shm-usage",
		"--no-sandbox",
		"--disable-gpu-sandbox",
		"--in-process-gpu",
		mainEntry,
	];
	const electron = spawn(electronBin, electronArgs, {
		cwd: join(REPO_ROOT, "apps/electron"),
		env,
		stdio: ["ignore", logFd, logFd],
		detached: true,
	});
	electron.unref();
	closeSync(logFd);

	await waitHttp(`http://127.0.0.1:${cdpPort}/json/version`, { timeoutMs: 120_000 });
	// Wait until a page target pointing at the Vite origin appears
	const start = Date.now();
	while (Date.now() - start < 120_000) {
		const pages = await listPages(cdpPort);
		if (pages.some((p) => (p.url || "").includes(`localhost:${VITE_PORT}`))) break;
		if (pages.length) break;
		await sleep(500);
	}

	const state = {
		runId,
		lookHome,
		evidenceDir,
		cdpPort,
		vitePort: VITE_PORT,
		pids: { vite: vite.pid, electron: electron.pid },
		startedAt: new Date().toISOString(),
		repoRoot: REPO_ROOT,
		logPath,
	};
	saveState(state);
	console.log(JSON.stringify({ ok: true, ...state }, null, 2));
}

async function cmdDoctor() {
	const state = loadState();
	const report = { runId: state.runId, checks: [] };
	const push = (name, ok, detail) => report.checks.push({ name, ok, detail });

	try {
		const vite = await fetch(`http://127.0.0.1:${state.vitePort}/`);
		push("vite", vite.ok, `http://127.0.0.1:${state.vitePort}/ → ${vite.status}`);
	} catch (err) {
		push("vite", false, String(err));
	}

	try {
		const ver = await cdpHttp(state.cdpPort, "/json/version");
		push("cdp", true, ver.Browser || ver["User-Agent"] || "ok");
	} catch (err) {
		push("cdp", false, String(err));
	}

	try {
		const pages = await listPages(state.cdpPort);
		const page = pickRendererPage(pages);
		push(
			"renderer-page",
			Boolean(page),
			page ? `${page.title || "(no title)"} @ ${page.url}` : "no page targets",
		);
	} catch (err) {
		push("renderer-page", false, String(err));
	}

	push("look-home", existsSync(state.lookHome), state.lookHome);
	push(
		"look-home-disposable",
		!state.lookHome.endsWith("/.look") && !state.lookHome.endsWith("/.look-dev"),
		state.lookHome,
	);

	const alive = (pid) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	push("vite-pid", alive(state.pids.vite), `pid ${state.pids.vite}`);
	push("electron-pid", alive(state.pids.electron), `pid ${state.pids.electron}`);

	report.ok = report.checks.every((c) => c.ok);
	console.log(JSON.stringify(report, null, 2));
	if (!report.ok) process.exitCode = 1;
}

async function cmdCdp(args) {
	const state = loadState();
	const method = args[0];
	if (!method) throw new Error("cdp requires <method>");
	const params = args[1] ? JSON.parse(args[1]) : {};
	const result = await withCdpSession(state.cdpPort, ({ send }) => send(method, params));
	console.log(JSON.stringify(result, null, 2));
}

async function cmdEval(args) {
	const state = loadState();
	const expression = args.join(" ");
	if (!expression) throw new Error("eval requires a JS expression");
	const result = await withCdpSession(state.cdpPort, ({ send }) =>
		send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }),
	);
	console.log(JSON.stringify(result, null, 2));
}

async function cmdAxTree(args) {
	const state = loadState();
	const outPath = argValue(args, "--path") || join(state.evidenceDir, "ax-tree.json");
	const result = await withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Accessibility.enable");
		return send("Accessibility.getFullAXTree");
	});
	mkdirSync(join(outPath, ".."), { recursive: true });
	writeFileSync(outPath, JSON.stringify(result, null, 2));
	console.log(JSON.stringify({ ok: true, path: outPath, nodes: result.nodes?.length ?? 0 }, null, 2));
}

async function cmdScreenshot(args) {
	const state = loadState();
	const outPath = argValue(args, "--path") || join(state.evidenceDir, "screenshot.png");
	const result = await withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Page.enable");
		return send("Page.captureScreenshot", { format: "png" });
	});
	mkdirSync(join(outPath, ".."), { recursive: true });
	writeFileSync(outPath, Buffer.from(result.data, "base64"));
	console.log(JSON.stringify({ ok: true, path: outPath }, null, 2));
}

async function cmdClickAria(args) {
	const state = loadState();
	const name = argValue(args, "--name");
	if (!name) throw new Error("click-aria requires --name");
	const result = await withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Accessibility.enable");
		await send("DOM.enable");
		await send("Runtime.enable");
		const tree = await send("Accessibility.getFullAXTree");
		const node = (tree.nodes || []).find((n) => axName(n) === name);
		if (!node) {
			const sample = (tree.nodes || [])
				.map((n) => axName(n))
				.filter(Boolean)
				.slice(0, 40);
			throw new Error(`no AX node named ${JSON.stringify(name)}; sample names: ${JSON.stringify(sample)}`);
		}
		const backendId = node.backendDOMNodeId;
		if (!backendId) throw new Error(`AX node ${name} has no backendDOMNodeId`);
		const resolved = await send("DOM.resolveNode", { backendNodeId: backendId });
		const objectId = resolved.object?.objectId;
		if (!objectId) throw new Error("DOM.resolveNode returned no objectId");
		await send("Runtime.callFunctionOn", {
			objectId,
			functionDeclaration: "function () { this.click(); }",
		});
		return { clicked: name, backendDOMNodeId: backendId };
	});
	console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}


async function cmdWaitReady(args) {
	const state = loadState();
	const name = argValue(args, "--name") || "Sidebar navigation";
	const timeoutMs = Number(argValue(args, "--timeout") || 90_000);
	const start = Date.now();
	let lastCount = 0;
	while (Date.now() - start < timeoutMs) {
		try {
			const result = await withCdpSession(state.cdpPort, async ({ send }) => {
				await send("Accessibility.enable");
				await send("Runtime.enable");
				const ready = await send("Runtime.evaluate", {
					expression:
						"document.readyState === 'complete' && !!document.body && document.body.innerText.length > 0",
					returnByValue: true,
				});
				const tree = await send("Accessibility.getFullAXTree");
				const names = (tree.nodes || []).map((n) => axName(n)).filter(Boolean);
				return {
					domReady: Boolean(ready.result?.value),
					names,
					hasTarget: names.includes(name),
					nodeCount: (tree.nodes || []).length,
				};
			});
			lastCount = result.nodeCount;
			if (result.domReady && result.hasTarget) {
				console.log(JSON.stringify({ ok: true, name, waitedMs: Date.now() - start, ...result }, null, 2));
				return;
			}
		} catch (err) {
			lastCount = String(err);
		}
		await sleep(750);
	}
	throw new Error(`wait-ready timeout for AX name ${JSON.stringify(name)}; last=${lastCount}`);
}

async function cmdCleanup() {
	if (!existsSync(STATE_PATH)) {
		console.log(JSON.stringify({ ok: true, note: "no active run" }));
		return;
	}
	const state = loadState();
	for (const [label, pid] of Object.entries(state.pids || {})) {
		if (!pid) continue;
		try {
			process.kill(-pid, "SIGTERM");
		} catch {
			try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
		}
		console.error(`sent SIGTERM to ${label} pid ${pid} (process group)`);
	}
	await sleep(1500);
	for (const pid of Object.values(state.pids || {})) {
		if (!pid) continue;
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
		}
	}
	// Keep evidenceDir and lookHome; only clear the active pointer.
	rmSync(STATE_PATH, { force: true });
	console.log(
		JSON.stringify(
			{
				ok: true,
				evidenceDir: state.evidenceDir,
				lookHome: state.lookHome,
				note: "evidence and look-home retained; active-run.json removed",
			},
			null,
			2,
		),
	);
}

function argValue(args, flag) {
	const i = args.indexOf(flag);
	if (i === -1) return undefined;
	return args[i + 1];
}

const [cmd, ...rest] = process.argv.slice(2);
const commands = {
	launch: () => cmdLaunch(rest),
	doctor: () => cmdDoctor(),
	cdp: () => cmdCdp(rest),
	eval: () => cmdEval(rest),
	"ax-tree": () => cmdAxTree(rest),
	screenshot: () => cmdScreenshot(rest),
	"click-aria": () => cmdClickAria(rest),
	"wait-ready": () => cmdWaitReady(rest),
	cleanup: () => cmdCleanup(),
};

if (!cmd || !commands[cmd]) {
	usage();
	process.exit(cmd ? 1 : 0);
}

commands[cmd]().catch((err) => {
	console.error(String(err?.stack || err));
	process.exit(1);
});
