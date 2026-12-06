#!/usr/bin/env node
/**
 * control-look — launch / doctor / CDP drive / cleanup for verify-look.
 * Pure Node (no Playwright). Talks to Electron via --remote-debugging-port.
 */
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
	rmSync,
	openSync,
	closeSync,
	realpathSync,
} from "node:fs";
import { join, resolve, dirname, basename, sep } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const SKILL_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(SKILL_ROOT, "../../..");
const RUNS_ROOT = join(SKILL_ROOT, "artifacts", "runs");
const STATE_PATH = join(RUNS_ROOT, "active-run.json");
const DEFAULT_CDP = 9222;
const VITE_PORT = 5174;
/** Safe disposable run ids only — no path separators, spaces, or `..`. */
export const RUN_ID_RE = /^[A-Za-z0-9._-]+$/;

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
  control-look cleanup [--force]
`);
}

function loadState() {
	if (!existsSync(STATE_PATH)) throw new Error(`no active run at ${STATE_PATH}; run launch first`);
	return JSON.parse(readFileSync(STATE_PATH, "utf8"));
}

function saveState(state) {
	mkdirSync(RUNS_ROOT, { recursive: true });
	writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

/** Resolve as far as the filesystem allows (handles missing leaf + symlink parents). */
export function resolvePathForGuard(inputPath) {
	const absolute = resolve(inputPath);
	const parts = [];
	let cur = absolute;
	while (true) {
		try {
			const real = realpathSync(cur);
			return parts.length ? join(real, ...parts.reverse()) : real;
		} catch {
			const parent = dirname(cur);
			if (parent === cur) return absolute;
			parts.push(basename(cur));
			cur = parent;
		}
	}
}

export function isPathEqualOrInside(child, parent) {
	const childAbs = resolve(child);
	const parentAbs = resolve(parent);
	if (childAbs === parentAbs) return true;
	const prefix = parentAbs.endsWith(sep) ? parentAbs : parentAbs + sep;
	return childAbs.startsWith(prefix);
}

export function assertSafeRunId(runId) {
	if (typeof runId !== "string" || !RUN_ID_RE.test(runId) || runId === "." || runId === "..") {
		throw new Error(
			`invalid --run-id ${JSON.stringify(runId)}; must match ${String(RUN_ID_RE)} and must not be "." or ".."`,
		);
	}
	return runId;
}

/**
 * Refuse real ~/.look / ~/.look-dev (and anything inside them), including
 * trailing slashes, unresolved relatives, and symlink escapes.
 * Also require lookHome to sit under artifacts/runs/<safeId>/.
 */
export function assertDisposableLookHome(lookHome, runId, { homeDir = homedir() } = {}) {
	assertSafeRunId(runId);
	const resolvedHome = resolvePathForGuard(lookHome);
	const runRoot = resolve(RUNS_ROOT, runId);

	// Forbidden trees first (covers trailing slashes, relatives, and symlinks into real homes).
	for (const name of [".look", ".look-dev"]) {
		const forbidden = join(homeDir, name);
		const forbiddenResolved = resolvePathForGuard(forbidden);
		if (isPathEqualOrInside(resolvedHome, forbiddenResolved)) {
			throw new Error(
				`refusing to use ${name} (or a path inside it); pass a disposable --look-home under artifacts/runs/<run-id>/`,
			);
		}
	}

	if (!isPathEqualOrInside(resolvedHome, runRoot)) {
		throw new Error(
			`refusing --look-home ${JSON.stringify(lookHome)} → ${resolvedHome}; must be under ${runRoot}/`,
		);
	}
	return resolvedHome;
}

export function runPathsFor(runId) {
	assertSafeRunId(runId);
	const runRoot = join(RUNS_ROOT, runId);
	return {
		runRoot,
		lookHome: join(runRoot, "look-home"),
		userDataDir: join(runRoot, "electron-user-data"),
		evidenceDir: join(runRoot, "evidence"),
		logPath: join(runRoot, "launch.log"),
	};
}

/** SIGTERM process groups, wait, then SIGKILL. Safe if pids are already gone. */
export async function killTrackedPids(pids, { graceMs = 1500, log = console.error } = {}) {
	const entries = Object.entries(pids || {}).filter(([, pid]) => Number.isInteger(pid) && pid > 0);
	for (const [label, pid] of entries) {
		try {
			process.kill(-pid, "SIGTERM");
		} catch {
			try {
				process.kill(pid, "SIGTERM");
			} catch {
				/* already gone */
			}
		}
		log(`sent SIGTERM to ${label} pid ${pid} (process group)`);
	}
	if (entries.length) await sleep(graceMs);
	for (const [, pid] of entries) {
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			try {
				process.kill(pid, "SIGKILL");
			} catch {
				/* gone */
			}
		}
	}
}

export function isPidAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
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
	await new Promise((resolveOpen, reject) => {
		ws.addEventListener("open", () => resolveOpen());
		ws.addEventListener("error", (err) => reject(err));
	});

	let nextId = 1;
	const pending = new Map();
	const onMessage = (ev) => {
		const data = typeof ev.data === "string" ? ev.data : ev.data.toString();
		const msg = JSON.parse(data);
		if (msg.id && pending.has(msg.id)) {
			const { resolve: res, reject: rej } = pending.get(msg.id);
			pending.delete(msg.id);
			if (msg.error) rej(new Error(JSON.stringify(msg.error)));
			else res(msg.result);
		}
	};
	ws.addEventListener("message", onMessage);

	const send = (method, params = {}) =>
		new Promise((res, rej) => {
			const id = nextId++;
			pending.set(id, { resolve: res, reject: rej });
			ws.send(JSON.stringify({ id, method, params }));
		});

	try {
		return await fn({ send, page });
	} finally {
		ws.close?.();
	}
}

async function cmdLaunch(args) {
	const rawRunId = argValue(args, "--run-id") || `run-${Date.now()}`;
	const runId = assertSafeRunId(rawRunId);
	const cdpPort = Number(argValue(args, "--cdp-port") || DEFAULT_CDP);
	const paths = runPathsFor(runId);
	const lookHome = assertDisposableLookHome(
		argValue(args, "--look-home") || paths.lookHome,
		runId,
	);
	const { userDataDir, evidenceDir, logPath } = paths;

	mkdirSync(lookHome, { recursive: true });
	mkdirSync(userDataDir, { recursive: true });
	mkdirSync(evidenceDir, { recursive: true });
	mkdirSync(RUNS_ROOT, { recursive: true });

	if (existsSync(STATE_PATH)) {
		throw new Error(`active run already exists at ${STATE_PATH}; run cleanup first`);
	}

	const logFd = openSync(logPath, "a");
	const pids = {};
	const state = {
		runId,
		lookHome,
		userDataDir,
		evidenceDir,
		cdpPort,
		vitePort: VITE_PORT,
		pids,
		startedAt: new Date().toISOString(),
		repoRoot: REPO_ROOT,
		logPath,
		partial: true,
	};
	// Persist early so a crashed/killed launch still leaves pids for cleanup.
	saveState(state);

	const env = {
		...process.env,
		LOOK_HOME: lookHome,
		SANDBOX_GPU_WORKAROUND: process.env.SANDBOX_GPU_WORKAROUND || "1",
		ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
	};

	let launchOk = false;
	try {
		// Bind IPv4 explicitly: default Vite "localhost" can be ::1-only, while
		// Electron and this harness use 127.0.0.1 (and application.ts loads :5174).
		const vite = spawn(
			"npm",
			[
				"run",
				"dev:renderer",
				"--workspace=@look/electron",
				"--",
				"--host",
				"127.0.0.1",
				"--port",
				String(VITE_PORT),
				"--strictPort",
			],
			{
				cwd: REPO_ROOT,
				env,
				stdio: ["ignore", logFd, logFd],
				detached: true,
			},
		);
		vite.unref();
		pids.vite = vite.pid;
		saveState(state);

		await waitHttp(`http://127.0.0.1:${VITE_PORT}/`, { timeoutMs: 120_000 });

		const mainEntry = join(REPO_ROOT, "apps/electron/dist/src/main/index.js");
		if (!existsSync(mainEntry)) {
			const build = spawn("npm", ["run", "build:main", "--workspace=@look/electron"], {
				cwd: REPO_ROOT,
				env,
				stdio: ["ignore", logFd, logFd],
			});
			const code = await new Promise((resolveExit) => build.on("exit", resolveExit));
			if (code !== 0) throw new Error(`build:main failed with ${code}; see ${logPath}`);
		}

		const electronBin = join(REPO_ROOT, "node_modules/.bin/electron");
		// Chromium switches MUST precede the app entry or Electron treats them as app argv.
		// --user-data-dir isolates requestSingleInstanceLock + Chromium profile from the real Look app.
		const electronArgs = [
			`--remote-debugging-port=${cdpPort}`,
			`--user-data-dir=${userDataDir}`,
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
		pids.electron = electron.pid;
		saveState(state);

		await waitHttp(`http://127.0.0.1:${cdpPort}/json/version`, { timeoutMs: 120_000 });
		const start = Date.now();
		while (Date.now() - start < 120_000) {
			const pages = await listPages(cdpPort);
			if (pages.some((p) => (p.url || "").includes(`localhost:${VITE_PORT}`))) break;
			if (pages.length) break;
			await sleep(500);
		}

		delete state.partial;
		saveState(state);
		launchOk = true;
		console.log(JSON.stringify({ ok: true, ...state }, null, 2));
	} finally {
		try {
			closeSync(logFd);
		} catch {
			/* already closed */
		}
		if (!launchOk) {
			await killTrackedPids(pids);
			rmSync(STATE_PATH, { force: true });
		}
	}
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
	let lookHomeDisposable = false;
	try {
		assertDisposableLookHome(state.lookHome, state.runId);
		lookHomeDisposable = true;
	} catch (err) {
		push("look-home-disposable", false, String(err));
	}
	if (lookHomeDisposable) push("look-home-disposable", true, state.lookHome);

	const runRoot = resolve(RUNS_ROOT, state.runId);
	const userDataDir = state.userDataDir || "";
	const userDataOk =
		Boolean(userDataDir) &&
		existsSync(userDataDir) &&
		isPathEqualOrInside(resolvePathForGuard(userDataDir), runRoot);
	push(
		"user-data-dir",
		userDataOk,
		userDataDir
			? `${userDataDir}${userDataOk ? "" : " (must exist under run directory)"}`
			: "missing userDataDir in active-run.json",
	);

	push("vite-pid", isPidAlive(state.pids?.vite), `pid ${state.pids?.vite}`);
	push("electron-pid", isPidAlive(state.pids?.electron), `pid ${state.pids?.electron}`);

	if (state.partial) {
		push("launch-complete", false, "active-run.json still marked partial; launch may have failed mid-way");
	}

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

async function cmdCleanup(args = []) {
	const force = args.includes("--force");
	if (!existsSync(STATE_PATH)) {
		console.log(JSON.stringify({ ok: true, note: "no active run" }));
		return;
	}
	let state;
	try {
		state = loadState();
	} catch (err) {
		if (!force) throw err;
		rmSync(STATE_PATH, { force: true });
		console.log(JSON.stringify({ ok: true, note: "removed unreadable active-run.json", force: true }));
		return;
	}
	await killTrackedPids(state.pids || {});
	rmSync(STATE_PATH, { force: true });
	console.log(
		JSON.stringify(
			{
				ok: true,
				evidenceDir: state.evidenceDir,
				lookHome: state.lookHome,
				userDataDir: state.userDataDir,
				partial: Boolean(state.partial),
				force,
				note: "evidence, look-home, and electron-user-data retained; active-run.json removed",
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

export async function main(argv = process.argv.slice(2)) {
	const [cmd, ...rest] = argv;
	const commands = {
		launch: () => cmdLaunch(rest),
		doctor: () => cmdDoctor(),
		cdp: () => cmdCdp(rest),
		eval: () => cmdEval(rest),
		"ax-tree": () => cmdAxTree(rest),
		screenshot: () => cmdScreenshot(rest),
		"click-aria": () => cmdClickAria(rest),
		"wait-ready": () => cmdWaitReady(rest),
		cleanup: () => cmdCleanup(rest),
	};

	if (!cmd || !commands[cmd]) {
		usage();
		process.exit(cmd ? 1 : 0);
		return;
	}

	await commands[cmd]();
}

const isMain =
	Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
	main().catch((err) => {
		console.error(String(err?.stack || err));
		process.exit(1);
	});
}

