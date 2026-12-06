// Past mistake: corrupt ~/.look/mcp.json (or project .look/mcp.json) was
// skipped with a warn, then persistConfig wrote { mcpServers: {} } and
// destroyed the only copy. loadConfigFile must backup before falling back.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let lookHome: string;
let fakeHome: string;
let cwd: string;

beforeEach(async () => {
	lookHome = await mkdtemp(join(tmpdir(), "look-mcp-corrupt-home-"));
	fakeHome = await mkdtemp(join(tmpdir(), "look-mcp-corrupt-user-"));
	cwd = await mkdtemp(join(tmpdir(), "look-mcp-corrupt-proj-"));
	vi.stubEnv("LOOK_HOME", lookHome);
	vi.resetModules();
	mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
	writeFileSync(join(fakeHome, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: {} }));
	mkdirSync(join(cwd, ".look"), { recursive: true });
});

afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	for (const d of [lookHome, fakeHome, cwd]) await rm(d, { recursive: true, force: true });
});

async function newManager() {
	const { MCPManager } = await import("../src/main/mcp/manager.js");
	return new MCPManager({ discoveryHome: fakeHome, hadPriorUserData: () => false });
}

function corruptBackups(dir: string, base: string): string[] {
	return readdirSync(dir).filter((name) => name.startsWith(`${base}.corrupt-`));
}

describe("MCPManager backs up corrupt mcp.json", () => {
	it("backs up LOOK_HOME/mcp.json on parse failure and skips without wiping the original yet", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const path = join(lookHome, "mcp.json");
		writeFileSync(path, "{ not json");
		const manager = await newManager();
		await manager.loadConfig("global", undefined, { loadProjectConfig: false });
		const backups = corruptBackups(lookHome, "mcp.json");
		expect(backups.length).toBe(1);
		expect(readFileSync(join(lookHome, backups[0]!), "utf8")).toBe("{ not json");
		// backupCorruptFile renames the original away so the next persist cannot overwrite it.
		expect(existsSync(path)).toBe(false);
	});

	it("backs up LOOK_HOME/mcp.json on bad shape (array root)", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(join(lookHome, "mcp.json"), "[]");
		const manager = await newManager();
		await manager.loadConfig("global", undefined, { loadProjectConfig: false });
		expect(corruptBackups(lookHome, "mcp.json").length).toBe(1);
	});

	it("backs up project .look/mcp.json on parse failure", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(join(cwd, ".look", "mcp.json"), "{ broken");
		const manager = await newManager();
		await manager.loadConfig("p", cwd, { loadProjectConfig: true });
		expect(corruptBackups(join(cwd, ".look"), "mcp.json").length).toBe(1);
	});

	it("after corrupt load, persistConfig still must not leave the user without a backup of the bad file", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "log").mockImplementation(() => {});
		writeFileSync(join(lookHome, "mcp.json"), "{ broken-user-mcp");
		const manager = await newManager();
		await manager.loadConfig("global", undefined, { loadProjectConfig: false });
		expect(corruptBackups(lookHome, "mcp.json").length).toBe(1);
		// Explicit save path (e.g. toggling) rewrites mcp.json from in-memory user configs.
		await manager.persistConfig("global");
		expect(corruptBackups(lookHome, "mcp.json").length).toBe(1);
		expect(JSON.parse(readFileSync(join(lookHome, "mcp.json"), "utf8"))).toEqual({ mcpServers: {} });
	});
});
