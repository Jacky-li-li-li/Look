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
	readdirSync,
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
  control-look fill-aria --name <accessibleName> --text <text>
  control-look wait-ready [--name <accessibleName>] [--timeout ms]
  control-look assert-ax --any-of <name>[,name...]
  control-look prove <open-settings|new-session|first-message|first-message-deepseek|all> [--timeout ms]
  control-look launch ... [--with-mock-llm | --with-deepseek]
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

/** CSS text-transform:uppercase can make AX names differ only by case. */
export function axNamesEqual(a, b) {
	return String(a).localeCompare(String(b), undefined, { sensitivity: "accent" }) === 0;
}

export function axTreeNames(tree) {
	return (tree.nodes || []).map((n) => axName(n)).filter(Boolean);
}

export function axTreeHasAnyName(tree, candidates) {
	const names = axTreeNames(tree);
	return candidates.some((want) => names.some((got) => axNamesEqual(got, want)));
}


function readSessionDraftCount(lookHome) {
	const path = join(lookHome, "session-drafts.json");
	if (!existsSync(path)) return { count: 0, entries: [] };
	try {
		const data = JSON.parse(readFileSync(path, "utf8"));
		const entries = Array.isArray(data?.entries) ? data.entries : [];
		return { count: entries.length, entries };
	} catch {
		return { count: 0, entries: [], corrupt: true };
	}
}

function countSessionJsonl(lookHome) {
	// Walk LOOK_HOME once (covers workspaces/ and projects/); dedupe paths.
	const found = [];
	const seen = new Set();
	const walk = (dir, depth = 0) => {
		if (depth > 8 || !existsSync(dir)) return;
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const ent of entries) {
			const full = join(dir, ent.name);
			if (ent.isDirectory()) {
				if (ent.name === "node_modules" || ent.name.startsWith(".")) continue;
				walk(full, depth + 1);
			} else if (ent.isFile() && ent.name.endsWith(".jsonl")) {
				if (seen.has(full)) continue;
				seen.add(full);
				found.push(full);
			}
		}
	};
	walk(lookHome);
	return found;
}


const MOCK_PROVIDER = "verify-mock";
const MOCK_MODEL = "verify-1";
const MOCK_SCRIPT = join(__dirname, "mock-openai-completions.mjs");

export function seedMockLlmHome(lookHome, baseUrl) {
	mkdirSync(lookHome, { recursive: true });
	const providers = {
		providers: [
			{
				name: MOCK_PROVIDER,
				baseUrl,
				api: "openai-completions",
				apiKey: "sk-verify-fixture-not-a-real-key",
				models: [
					{
						id: MOCK_MODEL,
						name: "Verify Mock",
						reasoning: false,
						input: ["text"],
						contextWindow: 128000,
						maxTokens: 1024,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					},
				],
			},
		],
	};
	writeFileSync(join(lookHome, "custom-providers.json"), JSON.stringify(providers, null, 2));
	// SDK SettingsManager fields + nightly-style trust so project prompts do not block.
	writeFileSync(
		join(lookHome, "settings.json"),
		JSON.stringify(
			{
				defaultProjectTrust: "always",
				defaultProvider: MOCK_PROVIDER,
				defaultModel: MOCK_MODEL,
			},
			null,
			2,
		),
	);
	return { provider: MOCK_PROVIDER, model: MOCK_MODEL, baseUrl };
}


const DEEPSEEK_PROVIDER = "deepseek";
const DEEPSEEK_MODEL = "deepseek-flash";
const DEEPSEEK_ENV = "DEEPSEEK_API_KEY";

/** Presence check only — never returns or logs the key value. */
export function requireDeepseekEnvKey() {
	const v = process.env[DEEPSEEK_ENV];
	if (typeof v !== "string" || v.trim().length === 0) {
		throw new Error(`${DEEPSEEK_ENV} is unset or empty; refuse to invent credentials`);
	}
	return { envVar: DEEPSEEK_ENV, present: true, length: v.trim().length };
}

/** Seed LOOK_HOME defaults for built-in DeepSeek. Never writes the API key to disk. */
export function seedDeepseekHome(lookHome) {
	mkdirSync(lookHome, { recursive: true });
	writeFileSync(
		join(lookHome, "settings.json"),
		JSON.stringify(
			{
				defaultProjectTrust: "always",
				defaultProvider: DEEPSEEK_PROVIDER,
				defaultModel: DEEPSEEK_MODEL,
			},
			null,
			2,
		),
	);
	// Leave auth.json absent/empty so the built-in provider uses DEEPSEEK_API_KEY from env.
	return { provider: DEEPSEEK_PROVIDER, model: DEEPSEEK_MODEL, envVar: DEEPSEEK_ENV, keyOnDisk: false };
}

/** Redact any accidental key material before writing evidence files. */
function redactSecrets(text) {
	let out = String(text ?? "");
	const key = process.env[DEEPSEEK_ENV];
	if (typeof key === "string" && key.length > 0) {
		out = out.split(key).join("[REDACTED_DEEPSEEK_API_KEY]");
	}
	return out;
}

function summarizeSessionJsonl(raw) {
	const roles = [];
	let assistantExcerpt = null;
	let provider = null;
	let model = null;
	let userSeen = false;
	let assistantSeen = false;
	for (const line of String(raw).split("\n")) {
		if (!line.trim()) continue;
		let obj;
		try {
			obj = JSON.parse(line);
		} catch {
			continue;
		}
		if (obj.type === "model_change") {
			provider = obj.provider || provider;
			model = obj.modelId || model;
		}
		if (obj.type === "message" && obj.message?.role) {
			roles.push(obj.message.role);
			if (obj.message.role === "user") userSeen = true;
			if (obj.message.role === "assistant") {
				assistantSeen = true;
				provider = obj.message.provider || provider;
				model = obj.message.model || model;
				if (!assistantExcerpt) {
					const parts = Array.isArray(obj.message.content) ? obj.message.content : [];
					const text = parts
						.filter((p) => p && p.type === "text" && typeof p.text === "string")
						.map((p) => p.text)
						.join("");
					assistantExcerpt = text.slice(0, 120);
				}
			}
		}
	}
	return {
		roles,
		userSeen,
		assistantSeen,
		provider,
		model,
		assistantExcerpt,
		looksLikeMock: assistantExcerpt === "verify-look first-message ok",
	};
}


async function startMockLlmServer(runRoot) {
	const stateFile = join(runRoot, "mock-llm.json");
	const child = spawn(process.execPath, [MOCK_SCRIPT, "--state-file", stateFile], {
		cwd: REPO_ROOT,
		stdio: ["ignore", "ignore", "ignore"],
		detached: true,
	});
	child.unref();
	const started = Date.now();
	while (Date.now() - started < 10_000) {
		if (existsSync(stateFile)) {
			const info = JSON.parse(readFileSync(stateFile, "utf8"));
			if (info.port) {
				await waitHttp(`http://127.0.0.1:${info.port}/health`, { timeoutMs: 5_000 });
				return { ...info, pid: child.pid, stateFile };
			}
		}
		await sleep(50);
	}
	try {
		process.kill(-child.pid, "SIGTERM");
	} catch {
		try {
			process.kill(child.pid, "SIGTERM");
		} catch {
			/* */
		}
	}
	throw new Error(`mock-openai-completions failed to write ${stateFile}`);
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

	const withMockLlm = args.includes("--with-mock-llm");
	const withDeepseek = args.includes("--with-deepseek");
	if (withMockLlm && withDeepseek) {
		throw new Error("launch: pass only one of --with-mock-llm or --with-deepseek");
	}
	let mockLlm = null;
	let deepseek = null;
	if (withMockLlm) {
		mockLlm = await startMockLlmServer(paths.runRoot);
		seedMockLlmHome(lookHome, mockLlm.baseUrl);
	}
	if (withDeepseek) {
		const keyMeta = requireDeepseekEnvKey();
		deepseek = { ...seedDeepseekHome(lookHome), keyPresent: keyMeta.present, keyLength: keyMeta.length };
		// Key stays in process.env only; Electron/Vite inherit env. Never write auth.json.
	}

	const logFd = openSync(logPath, "a");
	const pids = {};
	if (mockLlm?.pid) pids.mockLlm = mockLlm.pid;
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
		mockLlm: mockLlm
			? { port: mockLlm.port, baseUrl: mockLlm.baseUrl, provider: MOCK_PROVIDER, model: MOCK_MODEL }
			: null,
		deepseek: deepseek
			? {
					provider: deepseek.provider,
					model: deepseek.model,
					envVar: deepseek.envVar,
					keyOnDisk: false,
					keyPresent: true,
				}
			: null,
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
		const matches = (tree.nodes || []).filter((n) => axNamesEqual(axName(n), name) && n.backendDOMNodeId);
		const preferredRoles = new Set(["button", "link", "tab", "menuitem"]);
		const node =
			matches.find((n) => preferredRoles.has(String(n.role?.value || n.role || "").toLowerCase())) ||
			matches[0];
		if (!node) {
			const sample = axTreeNames(tree).slice(0, 40);
			throw new Error(`no AX node named ${JSON.stringify(name)}; sample names: ${JSON.stringify(sample)}`);
		}
		const backendId = node.backendDOMNodeId;
		if (!backendId) throw new Error(`AX node ${name} has no backendDOMNodeId`);
		const resolved = await send("DOM.resolveNode", { backendNodeId: backendId });
		const objectId = resolved.object?.objectId;
		if (!objectId) throw new Error("DOM.resolveNode returned no objectId");
		// Nested label spans (e.g. CSS-uppercased "SETTINGS") are not the
		// interactive control — walk to the closest button/link first.
		await send("Runtime.callFunctionOn", {
			objectId,
			functionDeclaration: `function () {
				const el = this.closest && (this.closest("button, [role=button], a, [role=link], [role=tab]") || this);
				el.click();
				return el.tagName || el.getAttribute("role") || "unknown";
			}`,
			returnByValue: true,
		});
		return { clicked: name, backendDOMNodeId: backendId };
	});
	console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}


async function cmdFillAria(args) {
	const state = loadState();
	const name = argValue(args, "--name");
	const text = argValue(args, "--text");
	if (!name) throw new Error("fill-aria requires --name");
	if (text === undefined) throw new Error("fill-aria requires --text");
	const result = await withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Accessibility.enable");
		await send("DOM.enable");
		await send("Runtime.enable");
		const tree = await send("Accessibility.getFullAXTree");
		const matches = (tree.nodes || []).filter((n) => axNamesEqual(axName(n), name) && n.backendDOMNodeId);
		const node = matches[0];
		if (!node) {
			throw new Error(`no AX node named ${JSON.stringify(name)}; sample=${JSON.stringify(axTreeNames(tree).slice(0, 40))}`);
		}
		const resolved = await send("DOM.resolveNode", { backendNodeId: node.backendDOMNodeId });
		const objectId = resolved.object?.objectId;
		if (!objectId) throw new Error("DOM.resolveNode returned no objectId");
		await send("DOM.focus", { backendNodeId: node.backendDOMNodeId });
		await send("Runtime.callFunctionOn", {
			objectId,
			functionDeclaration: `function (value) {
				const el = this;
				el.focus();
				// contenteditable chat input listens for input events
				if (el.isContentEditable) {
					el.textContent = "";
					el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
					el.textContent = value;
					el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
				} else if ("value" in el) {
					el.value = value;
					el.dispatchEvent(new Event("input", { bubbles: true }));
				} else {
					el.textContent = value;
					el.dispatchEvent(new Event("input", { bubbles: true }));
				}
				return el.isContentEditable ? "contenteditable" : el.tagName;
			}`,
			arguments: [{ value: text }],
			returnByValue: true,
		});
		return { filled: name, chars: text.length };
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
				const names = axTreeNames(tree);
				return {
					domReady: Boolean(ready.result?.value),
					names,
					hasTarget: names.some((got) => axNamesEqual(got, name)),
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


async function collectAx(state) {
	return withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Accessibility.enable");
		const tree = await send("Accessibility.getFullAXTree");
		return { tree, names: axTreeNames(tree) };
	});
}

async function captureScreenshot(state, outPath) {
	const result = await withCdpSession(state.cdpPort, async ({ send }) => {
		await send("Page.enable");
		return send("Page.captureScreenshot", { format: "png" });
	});
	mkdirSync(join(outPath, ".."), { recursive: true });
	writeFileSync(outPath, Buffer.from(result.data, "base64"));
	return outPath;
}

async function cmdAssertAx(args) {
	const state = loadState();
	const raw = argValue(args, "--any-of");
	if (!raw) throw new Error("assert-ax requires --any-of <name>[,name...]");
	const candidates = raw.split(",").map((s) => s.trim()).filter(Boolean);
	const { tree, names } = await collectAx(state);
	const ok = axTreeHasAnyName(tree, candidates);
	console.log(JSON.stringify({ ok, candidates, matched: names.filter((n) => candidates.some((c) => axNamesEqual(c, n))) }, null, 2));
	if (!ok) {
		throw new Error(`assert-ax failed; none of ${JSON.stringify(candidates)} in AX tree. sample=${JSON.stringify(names.slice(0, 40))}`);
	}
}

async function waitForAxAny(state, candidates, timeoutMs) {
	const start = Date.now();
	let last = [];
	while (Date.now() - start < timeoutMs) {
		const { names } = await collectAx(state);
		last = names;
		if (candidates.some((want) => names.some((got) => axNamesEqual(got, want)))) {
			return names;
		}
		await sleep(500);
	}
	throw new Error(`timeout waiting for AX any of ${JSON.stringify(candidates)}; sample=${JSON.stringify(last.slice(0, 40))}`);
}

async function proveOpenSettings(state, timeoutMs) {
	const evidence = join(state.evidenceDir, "open-settings");
	mkdirSync(evidence, { recursive: true });
	await cmdWaitReady(["--name", "Sidebar navigation", "--timeout", String(timeoutMs)]);
	const before = await collectAx(state);
	writeFileSync(join(evidence, "ax-before.json"), JSON.stringify(before.tree, null, 2));
	await captureScreenshot(state, join(evidence, "ui-before.png"));
	// Footer button AX name is often "You SETTINGS" (avatar name + uppercased label).
	let clicked = null;
	for (const label of ["You SETTINGS", "Settings", "SETTINGS"]) {
		try {
			await cmdClickAria(["--name", label]);
			clicked = label;
			break;
		} catch {
			/* try next */
		}
	}
	if (!clicked) throw new Error("open-settings: could not click Settings footer control");
	const afterNames = await waitForAxAny(state, ["General", "Profile", "API Keys", "About"], timeoutMs);
	const after = await collectAx(state);
	writeFileSync(join(evidence, "ax-after.json"), JSON.stringify(after.tree, null, 2));
	await captureScreenshot(state, join(evidence, "ui-after.png"));
	const proof = {
		feature: "open-settings",
		ok: true,
		clicked,
		proofNames: afterNames.filter((n) => ["General", "Profile", "API Keys", "About"].some((c) => axNamesEqual(c, n))),
		evidenceDir: evidence,
	};
	writeFileSync(join(evidence, "proof.json"), JSON.stringify(proof, null, 2));
	return proof;
}

async function proveNewSession(state, timeoutMs) {
	const evidence = join(state.evidenceDir, "new-session");
	mkdirSync(evidence, { recursive: true });
	await cmdWaitReady(["--name", "Sidebar navigation", "--timeout", String(timeoutMs)]);
	// Leave settings if still open from a prior prove in the same run.
	const pre = await collectAx(state);
	if (pre.names.some((n) => axNamesEqual(n, "General") || axNamesEqual(n, "Profile"))) {
		// Best-effort: click Back if present; otherwise proceed — Create first session may still be reachable.
		try {
			await cmdClickAria(["--name", "Back"]);
			await sleep(500);
		} catch {
			/* ignore */
		}
	}
	const beforeDrafts = readSessionDraftCount(state.lookHome);
	const beforeFiles = countSessionJsonl(state.lookHome);
	const before = await collectAx(state);
	writeFileSync(join(evidence, "ax-before.json"), JSON.stringify(before.tree, null, 2));
	await captureScreenshot(state, join(evidence, "ui-before.png"));

	const clickOrder = ["Create first session", "New session"];
	let clicked = null;
	let lastErr = null;
	for (const label of clickOrder) {
		if (!before.names.some((n) => axNamesEqual(n, label))) continue;
		try {
			await cmdClickAria(["--name", label]);
			clicked = label;
			break;
		} catch (err) {
			lastErr = err;
		}
	}
	if (!clicked) {
		throw new Error(
			`new-session: no clickable Create first session / New session in AX; lastErr=${lastErr}; sample=${JSON.stringify(before.names.slice(0, 40))}`,
		);
	}

	const start = Date.now();
	let afterDrafts = beforeDrafts;
	let afterFiles = beforeFiles;
	let afterNames = [];
	while (Date.now() - start < timeoutMs) {
		afterDrafts = readSessionDraftCount(state.lookHome);
		afterFiles = countSessionJsonl(state.lookHome);
		afterNames = (await collectAx(state)).names;
		const draftGrew = afterDrafts.count > beforeDrafts.count;
		const jsonlGrew = afterFiles.length > beforeFiles.length;
		const uiReady =
			afterNames.some((n) => axNamesEqual(n, "Send")) ||
			afterNames.some((n) => axNamesEqual(n, "chat input")) ||
			afterNames.some((n) => axNamesEqual(n, "New chat"));
		if ((draftGrew || jsonlGrew) && uiReady) break;
		await sleep(700);
	}
	afterDrafts = readSessionDraftCount(state.lookHome);
	afterFiles = countSessionJsonl(state.lookHome);
	const after = await collectAx(state);
	writeFileSync(join(evidence, "ax-after.json"), JSON.stringify(after.tree, null, 2));
	await captureScreenshot(state, join(evidence, "ui-after.png"));
	const draftGrew = afterDrafts.count > beforeDrafts.count;
	const jsonlGrew = afterFiles.length > beforeFiles.length;
	const uiReady =
		after.names.some((n) => axNamesEqual(n, "Send")) ||
		after.names.some((n) => axNamesEqual(n, "chat input")) ||
		after.names.some((n) => axNamesEqual(n, "New chat"));
	const ok = (draftGrew || jsonlGrew) && uiReady;
	const proof = {
		feature: "new-session",
		ok,
		clicked,
		draftsBefore: beforeDrafts.count,
		draftsAfter: afterDrafts.count,
		sessionJsonlBefore: beforeFiles.length,
		sessionJsonlAfter: afterFiles.length,
		uiReady,
		note: "New sessions are draft rows in session-drafts.json until the first persisted message writes a .jsonl",
		evidenceDir: evidence,
	};
	writeFileSync(join(evidence, "proof.json"), JSON.stringify(proof, null, 2));
	if (!ok) {
		throw new Error(
			`new-session: expected draft/jsonl growth and chat UI after ${JSON.stringify(clicked)}; proof=${JSON.stringify(proof)}; sampleAX=${JSON.stringify(after.names.slice(0, 50))}`,
		);
	}
	return proof;
}


async function driveFirstMessageUi(state, timeoutMs, { evidence, prompt }) {
	await cmdWaitReady(["--name", "Sidebar navigation", "--timeout", String(timeoutMs)]);

	const pre = await collectAx(state);
	if (pre.names.some((n) => axNamesEqual(n, "General") || axNamesEqual(n, "Profile"))) {
		try {
			await cmdClickAria(["--name", "Back"]);
			await sleep(400);
		} catch {
			/* */
		}
	}

	const beforeFiles = countSessionJsonl(state.lookHome);
	const before = await collectAx(state);
	writeFileSync(join(evidence, "ax-before.json"), redactSecrets(JSON.stringify(before.tree, null, 2)));
	await captureScreenshot(state, join(evidence, "ui-before.png"));

	if (!before.names.some((n) => axNamesEqual(n, "chat input") || axNamesEqual(n, "Send"))) {
		const clickOrder = ["Create first session", "New session"];
		let clicked = null;
		for (const label of clickOrder) {
			if (!before.names.some((n) => axNamesEqual(n, label))) continue;
			try {
				await cmdClickAria(["--name", label]);
				clicked = label;
				break;
			} catch {
				/* */
			}
		}
		if (!clicked) {
			throw new Error(`first-message: no session entry point; sample=${JSON.stringify(before.names.slice(0, 40))}`);
		}
		await waitForAxAny(state, ["chat input", "Send"], timeoutMs);
	}

	await cmdFillAria(["--name", "chat input", "--text", prompt]);
	await sleep(300);
	await cmdClickAria(["--name", "Send"]);

	const started = Date.now();
	let afterFiles = beforeFiles;
	let summary = null;
	// Wait until a session .jsonl exists AND (when possible) contains an assistant
	// message. Real providers create the file before the reply finishes.
	while (Date.now() - started < timeoutMs) {
		afterFiles = countSessionJsonl(state.lookHome);
		if (afterFiles.length > beforeFiles.length) {
			const raw = readFileSync(afterFiles[afterFiles.length - 1], "utf8");
			summary = summarizeSessionJsonl(raw);
			if (summary.assistantSeen) break;
		}
		await sleep(700);
	}
	afterFiles = countSessionJsonl(state.lookHome);
	if (afterFiles.length > beforeFiles.length && !summary?.assistantSeen) {
		summary = summarizeSessionJsonl(readFileSync(afterFiles[afterFiles.length - 1], "utf8"));
	}
	const after = await collectAx(state);
	writeFileSync(join(evidence, "ax-after.json"), redactSecrets(JSON.stringify(after.tree, null, 2)));
	await captureScreenshot(state, join(evidence, "ui-after.png"));

	return { beforeFiles, afterFiles, after, summary };
}

async function proveFirstMessage(state, timeoutMs) {
	if (!state.mockLlm?.baseUrl) {
		throw new Error(
			"first-message requires launch --with-mock-llm (documented offline fixture). No real API keys are invented.",
		);
	}
	const evidence = join(state.evidenceDir, "first-message");
	mkdirSync(evidence, { recursive: true });
	const prompt = "verify-look first-message please reply briefly";
	const { beforeFiles, afterFiles, after } = await driveFirstMessageUi(state, timeoutMs, { evidence, prompt });

	const grew = afterFiles.length > beforeFiles.length;
	const relative = afterFiles.map((f) => f.replace(state.lookHome + "/", ""));
	let copied = null;
	let summary = null;
	if (grew) {
		const src = afterFiles[afterFiles.length - 1];
		const raw = redactSecrets(readFileSync(src, "utf8"));
		writeFileSync(join(evidence, "session.jsonl"), raw);
		copied = "session.jsonl";
		summary = summarizeSessionJsonl(raw);
	}
	const proof = {
		feature: "first-message",
		ok: grew,
		prompt,
		mockLlm: state.mockLlm,
		sessionJsonlBefore: beforeFiles.length,
		sessionJsonlAfter: afterFiles.length,
		sessionFilesAfter: relative,
		copiedEvidence: copied,
		sessionSummary: summary,
		note: "Uses launch --with-mock-llm fixture (local OpenAI-compatible server + custom provider). Not a real user API key.",
		evidenceDir: evidence,
	};
	writeFileSync(join(evidence, "proof.json"), JSON.stringify(proof, null, 2));
	if (!grew) {
		throw new Error(
			`first-message: no .jsonl written under LOOK_HOME after Send; sampleAX=${JSON.stringify(after.names.slice(0, 50))}`,
		);
	}
	return proof;
}

async function proveFirstMessageDeepseek(state, timeoutMs) {
	if (!state.deepseek?.provider) {
		throw new Error("first-message-deepseek requires launch --with-deepseek");
	}
	// Re-check presence only; never log the value.
	requireDeepseekEnvKey();

	const evidence = join(state.evidenceDir, "first-message-deepseek");
	mkdirSync(evidence, { recursive: true });
	const prompt = "Reply with exactly: deepseek-verify-ok";
	const { beforeFiles, afterFiles, after } = await driveFirstMessageUi(state, timeoutMs, { evidence, prompt });

	const grew = afterFiles.length > beforeFiles.length;
	const relative = afterFiles.map((f) => f.replace(state.lookHome + "/", ""));
	let copied = null;
	let summary = null;
	let failureClass = null;
	if (grew) {
		const src = afterFiles[afterFiles.length - 1];
		const raw = redactSecrets(readFileSync(src, "utf8"));
		writeFileSync(join(evidence, "session.jsonl"), raw);
		copied = "session.jsonl";
		summary = summarizeSessionJsonl(raw);
	} else {
		failureClass = "no-session-jsonl";
	}

	const providerOk = summary?.provider === DEEPSEEK_PROVIDER;
	const notMock = summary && !summary.looksLikeMock;
	const ok = Boolean(grew && summary?.userSeen && summary?.assistantSeen && providerOk && notMock);

	if (grew && summary && !summary.assistantSeen) failureClass = failureClass || "no-assistant-message";
	if (grew && summary && !summary.userSeen) failureClass = failureClass || "no-user-message";
	if (grew && summary && !providerOk) failureClass = failureClass || "provider-not-deepseek";
	if (grew && summary?.looksLikeMock) failureClass = failureClass || "mock-reply-detected";

	const proof = {
		feature: "first-message-deepseek",
		ok,
		prompt,
		deepseek: state.deepseek,
		sessionJsonlBefore: beforeFiles.length,
		sessionJsonlAfter: afterFiles.length,
		sessionFilesAfter: relative,
		copiedEvidence: copied,
		sessionSummary: summary
			? {
					roles: summary.roles,
					userSeen: summary.userSeen,
					assistantSeen: summary.assistantSeen,
					provider: summary.provider,
					model: summary.model,
					assistantExcerpt: summary.assistantExcerpt,
				}
			: null,
		failureClass,
		note: "Built-in deepseek provider; DEEPSEEK_API_KEY via env into disposable LOOK_HOME (key never written to disk or evidence).",
		evidenceDir: evidence,
	};
	writeFileSync(join(evidence, "proof.json"), redactSecrets(JSON.stringify(proof, null, 2)));
	if (!ok) {
		throw new Error(
			redactSecrets(
				`first-message-deepseek failed class=${failureClass || "unknown"}; sampleAX=${JSON.stringify(after.names.slice(0, 40))}`,
			),
		);
	}
	return proof;
}


async function cmdProve(args) {
	const feature = args[0];
	if (
		!feature ||
		!["open-settings", "new-session", "first-message", "first-message-deepseek", "all"].includes(feature)
	) {
		throw new Error("prove requires <open-settings|new-session|first-message|first-message-deepseek|all>");
	}
	const timeoutMs = Number(argValue(args, "--timeout") || 90_000);
	const state = loadState();
	const results = [];
	if (feature === "open-settings" || feature === "all") {
		results.push(await proveOpenSettings(state, timeoutMs));
	}
	if (feature === "new-session" || feature === "all") {
		results.push(await proveNewSession(state, timeoutMs));
	}
	if (feature === "first-message" || feature === "all") {
		results.push(await proveFirstMessage(state, timeoutMs));
	}
	// DeepSeek is opt-in (needs DEEPSEEK_API_KEY + network); not part of `all`.
	if (feature === "first-message-deepseek") {
		results.push(await proveFirstMessageDeepseek(state, Math.max(timeoutMs, 180_000)));
	}
	console.log(JSON.stringify({ ok: true, results }, null, 2));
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
		"fill-aria": () => cmdFillAria(rest),
		"wait-ready": () => cmdWaitReady(rest),
		"assert-ax": () => cmdAssertAx(rest),
		prove: () => cmdProve(rest),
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

