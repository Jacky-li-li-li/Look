// ============================================================
// Guard: LOOK_HOME JSON readers must backup corrupt files.
//
// Past mistake: parse failures fell back to defaults, then the next
// save overwrote the only copy of user data (projects, prompts,
// drafts, ui-settings, profile, transcribe). Required call sites
// must use backupCorruptFile or readJsonFileWithCorruptBackup.
// ============================================================

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(__dirname, "../../..");

const REQUIRED = [
	"apps/electron/src/main/utils/locked-json-store.ts",
	"apps/electron/src/main/session/services/session-draft-index.ts",
	"apps/electron/src/main/system/user-profile.ts",
	"apps/electron/src/main/transcribe/settings.ts",
	"apps/electron/src/main/settings/store.ts",
	"apps/electron/src/main/settings/prompt-store.ts",
	"apps/electron/src/main/projects/project-service.ts",
	"apps/electron/src/main/security/secrets.ts",
	"apps/electron/src/main/settings/custom-providers.ts",
	"apps/electron/src/main/im/im-storage.ts",
	"apps/electron/src/main/mcp/manager.ts",
	"apps/electron/src/main/settings/migrate.ts",
] as const;

describe("corrupt JSON entry points", () => {
	it.each(REQUIRED)("%s backs up corrupt user-data JSON", (relativePath) => {
		const source = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
		expect(source.includes("readJsonFileWithCorruptBackup") || source.includes("backupCorruptFile")).toBe(true);
	});

	it("still exports the legacy silent fallback for non-user-data callers", () => {
		const source = readFileSync(resolve(repositoryRoot, "apps/electron/src/main/utils/atomic-writer.ts"), "utf8");
		expect(source).toContain("export function readJsonFile<");
		expect(source).toContain("export function readJsonFileWithCorruptBackup<");
		expect(source).toContain("export function backupCorruptFile(");
	});
});
