// Past mistake: migrateLegacySettings swallowed corrupt ui-settings.json
// ("overwrite with our values below") and wrote a rebuilt file, destroying
// the only copy. Must backupCorruptFile before rewriting.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let lookHome: string;

beforeEach(async () => {
	lookHome = await mkdtemp(join(tmpdir(), "look-migrate-corrupt-"));
	vi.stubEnv("LOOK_HOME", lookHome);
	vi.resetModules();
	mkdirSync(lookHome, { recursive: true });
});

afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	await rm(lookHome, { recursive: true, force: true });
});

function backups(base: string): string[] {
	return readdirSync(lookHome).filter((name) => name.startsWith(`${base}.corrupt-`));
}

describe("migrateLegacySettings backs up corrupt LOOK_HOME JSON", () => {
	it("backs up corrupt ui-settings.json before rewriting from legacy settings fields", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(
			join(lookHome, "settings.json"),
			JSON.stringify({ language: "zh", preferredModel: "deepseek/deepseek-flash" }),
		);
		writeFileSync(join(lookHome, "ui-settings.json"), "{ not-json");
		const { migrateLegacySettings } = await import("../src/main/settings/migrate.js");
		const result = migrateLegacySettings();
		expect(result.migrated).toBe(true);
		expect(backups("ui-settings.json")).toHaveLength(1);
		expect(readFileSync(join(lookHome, backups("ui-settings.json")[0]!), "utf8")).toBe("{ not-json");
		const ui = JSON.parse(readFileSync(join(lookHome, "ui-settings.json"), "utf8"));
		expect(ui.language).toBe("zh");
	});

	it("backs up array-shaped ui-settings.json before rewrite", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(join(lookHome, "settings.json"), JSON.stringify({ language: "en" }));
		writeFileSync(join(lookHome, "ui-settings.json"), "[]");
		const { migrateLegacySettings } = await import("../src/main/settings/migrate.js");
		migrateLegacySettings();
		expect(backups("ui-settings.json")).toHaveLength(1);
	});

	it("backs up corrupt settings.json and skips migration without writing a replacement", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(join(lookHome, "settings.json"), "{ broken-settings");
		const { migrateLegacySettings } = await import("../src/main/settings/migrate.js");
		const result = migrateLegacySettings();
		expect(result).toEqual({ migrated: false, keys: [] });
		expect(backups("settings.json")).toHaveLength(1);
		expect(existsSync(join(lookHome, "settings.json"))).toBe(false);
	});
});
