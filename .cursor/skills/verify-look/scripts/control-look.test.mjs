/**
 * Unit / harness tests for control-look path guards and pid reap.
 * Run: node --test .cursor/skills/verify-look/scripts/control-look.test.mjs
 * Does not launch Electron or require a display.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
	mkdtempSync,
	mkdirSync,
	rmSync,
	symlinkSync,
	readFileSync,
	existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	assertSafeRunId,
	assertDisposableLookHome,
	resolvePathForGuard,
	isPathEqualOrInside,
	killTrackedPids,
	isPidAlive,
	runPathsFor,
	seedMockLlmHome,
	seedDeepseekHome,
	requireDeepseekEnvKey,
	RUN_ID_RE,
} from "./control-look.mjs";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const SKILL_ROOT = resolve(__dirname, "..");
const RUNS_ROOT = join(SKILL_ROOT, "artifacts", "runs");

describe("assertSafeRunId", () => {
	it("accepts alphanumerics, dots, underscores, hyphens", () => {
		assert.equal(assertSafeRunId("verify-jacky-1733"), "verify-jacky-1733");
		assert.equal(assertSafeRunId("run.1_2-3"), "run.1_2-3");
	});

	it("rejects path separators, .. alone, spaces, and empty", () => {
		for (const bad of ["", "../x", "a/b", "a\\b", "has space", "..", "foo/../bar", null, undefined]) {
			assert.throws(() => assertSafeRunId(bad), /invalid --run-id/);
		}
		// Dots inside an otherwise-safe id are allowed; traversal is blocked by separators + lookHome root.
		assert.match("a..b", RUN_ID_RE);
		assert.doesNotThrow(() => assertSafeRunId("a..b"));
	});

	it("rejects values that would traverse via path.join", () => {
		assert.throws(() => assertSafeRunId("foo/bar"), /invalid --run-id/);
		assert.throws(() => assertSafeRunId(".."), /invalid --run-id/);
		assert.throws(() => assertSafeRunId("../escape"), /invalid --run-id/);
	});
});

describe("assertDisposableLookHome", () => {
	let fakeHome;
	let runId;

	before(() => {
		fakeHome = mkdtempSync(join(tmpdir(), "control-look-home-"));
		mkdirSync(join(fakeHome, ".look"), { recursive: true });
		mkdirSync(join(fakeHome, ".look-dev"), { recursive: true });
		runId = `test-${Date.now()}`;
		mkdirSync(join(RUNS_ROOT, runId, "look-home"), { recursive: true });
	});

	after(() => {
		rmSync(fakeHome, { recursive: true, force: true });
		rmSync(join(RUNS_ROOT, runId), { recursive: true, force: true });
	});

	it("accepts the default disposable look-home under the run", () => {
		const paths = runPathsFor(runId);
		const got = assertDisposableLookHome(paths.lookHome, runId, { homeDir: fakeHome });
		assert.equal(got, resolvePathForGuard(paths.lookHome));
	});

	it("rejects real ~/.look and ~/.look-dev with trailing slashes", () => {
		assert.throws(
			() => assertDisposableLookHome(join(fakeHome, ".look"), runId, { homeDir: fakeHome }),
			/refusing to use/,
		);
		assert.throws(
			() => assertDisposableLookHome(join(fakeHome, ".look") + "/", runId, { homeDir: fakeHome }),
			/refusing to use/,
		);
		assert.throws(
			() => assertDisposableLookHome(join(fakeHome, ".look-dev"), runId, { homeDir: fakeHome }),
			/refusing to use/,
		);
	});

	it("rejects a subdirectory of the real look home even if under a crafted name", () => {
		const nested = join(fakeHome, ".look", "subdir");
		mkdirSync(nested, { recursive: true });
		assert.throws(
			() => assertDisposableLookHome(nested, runId, { homeDir: fakeHome }),
			/refusing to use|\.look/,
		);
	});

	it("rejects look-home outside artifacts/runs/<runId>/", () => {
		const outside = join(fakeHome, "outside-look-home");
		mkdirSync(outside, { recursive: true });
		assert.throws(
			() => assertDisposableLookHome(outside, runId, { homeDir: fakeHome }),
			/must be under/,
		);
	});

	it("rejects path traversal that escapes the run root via ..", () => {
		const sneaky = join(RUNS_ROOT, runId, "look-home", "..", "..", "..", "escape");
		assert.throws(
			() => assertDisposableLookHome(sneaky, runId, { homeDir: fakeHome }),
			/must be under/,
		);
	});

	it("rejects a symlink that resolves into the real ~/.look tree", () => {
		const linkPath = join(RUNS_ROOT, runId, "look-home-link");
		try {
			rmSync(linkPath, { force: true });
		} catch {
			/* */
		}
		symlinkSync(join(fakeHome, ".look"), linkPath);
		assert.throws(
			() => assertDisposableLookHome(linkPath, runId, { homeDir: fakeHome }),
			/refusing to use/,
		);
		rmSync(linkPath, { force: true });
	});
});

describe("isPathEqualOrInside / resolvePathForGuard", () => {
	it("treats trailing-slash variants as equal/inside", () => {
		const base = resolve("/tmp/control-look-path-a");
		assert.equal(isPathEqualOrInside(base, base), true);
		assert.equal(isPathEqualOrInside(base + "/", base), true);
		assert.equal(isPathEqualOrInside(join(base, "child"), base), true);
		assert.equal(isPathEqualOrInside(join(base, "..", "sibling"), base), false);
	});

	it("resolves missing leaf against existing ancestors", () => {
		const dir = mkdtempSync(join(tmpdir(), "control-look-resolve-"));
		const missing = join(dir, "nope", "leaf");
		assert.equal(resolvePathForGuard(missing), resolve(missing));
		rmSync(dir, { recursive: true, force: true });
	});
});

describe("killTrackedPids (failed-launch reap)", () => {
	it("SIGTERM/SIGKILL reaps a detached child so orphans do not remain", async () => {
		const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
			detached: true,
			stdio: "ignore",
		});
		child.unref();
		const pid = child.pid;
		assert.ok(pid > 0);
		assert.equal(isPidAlive(pid), true);
		await killTrackedPids({ orphan: pid }, { graceMs: 200, log() {} });
		// Give the kernel a beat after SIGKILL
		await sleep(100);
		assert.equal(isPidAlive(pid), false);
	});

	it("is a no-op for missing/invalid pids", async () => {
		await assert.doesNotReject(() =>
			killTrackedPids({ a: null, b: -1, c: undefined }, { graceMs: 10, log() {} }),
		);
	});
});

describe("electron argv ordering contract (source)", () => {
	it("passes --user-data-dir before the app entry in control-look.mjs", async () => {
		const src = await import("node:fs").then((fs) =>
			fs.readFileSync(join(__dirname, "control-look.mjs"), "utf8"),
		);
		const argsBlock = src.slice(src.indexOf("const electronArgs"), src.indexOf("const electron = spawn"));
		assert.match(argsBlock, /`--user-data-dir=\$\{userDataDir\}`/);
		const userDataIdx = argsBlock.indexOf("user-data-dir");
		const mainEntryIdx = argsBlock.indexOf("mainEntry");
		assert.ok(userDataIdx !== -1 && mainEntryIdx !== -1);
		assert.ok(userDataIdx < mainEntryIdx, "--user-data-dir must precede mainEntry");
		assert.match(src, /partial:\s*true/);
		assert.match(src, /killTrackedPids\(pids\)/);
	});
});

describe("runPathsFor", () => {
	it("places userData beside look-home under the run root", () => {
		const id = "paths-check-1";
		const paths = runPathsFor(id);
		assert.equal(paths.lookHome, join(RUNS_ROOT, id, "look-home"));
		assert.equal(paths.userDataDir, join(RUNS_ROOT, id, "electron-user-data"));
		assert.ok(isPathEqualOrInside(paths.userDataDir, paths.runRoot));
		assert.ok(isPathEqualOrInside(paths.lookHome, paths.runRoot));
	});
});

describe("seedMockLlmHome", () => {
	it("writes custom-providers.json and settings.json for the offline fixture", () => {
		const dir = mkdtempSync(join(tmpdir(), "control-look-mock-"));
		const seeded = seedMockLlmHome(dir, "http://127.0.0.1:9/v1");
		assert.equal(seeded.provider, "verify-mock");
		assert.equal(seeded.model, "verify-1");
		const providers = JSON.parse(readFileSync(join(dir, "custom-providers.json"), "utf8"));
		assert.equal(providers.providers[0].name, "verify-mock");
		assert.equal(providers.providers[0].api, "openai-completions");
		assert.equal(providers.providers[0].baseUrl, "http://127.0.0.1:9/v1");
		const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
		assert.equal(settings.defaultProvider, "verify-mock");
		assert.equal(settings.defaultModel, "verify-1");
		assert.equal(settings.defaultProjectTrust, "always");
		rmSync(dir, { recursive: true, force: true });
	});
});

describe("first-message / mock-llm source contracts", () => {
	it("wires fill-aria, prove first-message, and --with-mock-llm before Chromium entry switches remain first", () => {
		const src = readFileSync(join(__dirname, "control-look.mjs"), "utf8");
		assert.match(src, /fill-aria/);
		assert.match(src, /proveFirstMessage/);
		assert.match(src, /--with-mock-llm/);
		assert.match(src, /--with-deepseek/);
		assert.match(src, /first-message-deepseek/);
		assert.match(src, /mock-openai-completions\.mjs/);
		const argsBlock = src.slice(src.indexOf("const electronArgs"), src.indexOf("const electron = spawn"));
		const shmIdx = argsBlock.indexOf("disable-dev-shm-usage");
		const mainIdx = argsBlock.indexOf("mainEntry");
		assert.ok(shmIdx !== -1 && mainIdx !== -1 && shmIdx < mainIdx);
	});

	it("ships the mock OpenAI completions fixture script", () => {
		assert.equal(existsSync(join(__dirname, "mock-openai-completions.mjs")), true);
	});
});

describe("seedDeepseekHome / requireDeepseekEnvKey", () => {
	it("seeds settings without writing auth.json or the key", () => {
		const dir = mkdtempSync(join(tmpdir(), "control-look-deepseek-"));
		const seeded = seedDeepseekHome(dir);
		assert.equal(seeded.provider, "deepseek");
		assert.equal(seeded.model, "deepseek-flash");
		assert.equal(seeded.keyOnDisk, false);
		const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
		assert.equal(settings.defaultProvider, "deepseek");
		assert.equal(settings.defaultModel, "deepseek-flash");
		assert.equal(existsSync(join(dir, "auth.json")), false);
		rmSync(dir, { recursive: true, force: true });
	});

	it("requireDeepseekEnvKey checks presence only", () => {
		const prev = process.env.DEEPSEEK_API_KEY;
		try {
			delete process.env.DEEPSEEK_API_KEY;
			assert.throws(() => requireDeepseekEnvKey(), /DEEPSEEK_API_KEY/);
			process.env.DEEPSEEK_API_KEY = "x".repeat(8);
			const meta = requireDeepseekEnvKey();
			assert.equal(meta.present, true);
			assert.equal(meta.length, 8);
			assert.equal(meta.envVar, "DEEPSEEK_API_KEY");
			assert.equal(JSON.stringify(meta).includes("xxxxxxxx"), false);
		} finally {
			if (prev === undefined) delete process.env.DEEPSEEK_API_KEY;
			else process.env.DEEPSEEK_API_KEY = prev;
		}
	});
});
