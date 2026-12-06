import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("hasLookUserDataFromPreviousLaunch", () => {
	let lookHome: string;

	beforeEach(() => {
		lookHome = mkdtempSync(join(tmpdir(), "look-prior-"));
		vi.stubEnv("LOOK_HOME", lookHome);
		vi.resetModules();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		vi.resetModules();
		rmSync(lookHome, { recursive: true, force: true });
	});

	it("returns false when only projects.json exists (boot-written, past mistake)", async () => {
		writeFileSync(join(lookHome, "projects.json"), "[]");
		const { hasLookUserDataFromPreviousLaunch } = await import("../../src/main/mcp/manager.js");
		expect(hasLookUserDataFromPreviousLaunch()).toBe(false);
	});

	it("returns true when a candidate config predates process boot", async () => {
		writeFileSync(join(lookHome, "auth.json"), "{}");
		// Linux cannot set ctime backward via utimes; stub boot to the future so
		// the just-written file counts as prior-install data.
		const realNow = Date.now();
		vi.spyOn(Date, "now").mockReturnValue(realNow + 3_600_000);
		vi.spyOn(process, "uptime").mockReturnValue(0);
		const { hasLookUserDataFromPreviousLaunch } = await import("../../src/main/mcp/manager.js");
		expect(hasLookUserDataFromPreviousLaunch()).toBe(true);
	});
});
