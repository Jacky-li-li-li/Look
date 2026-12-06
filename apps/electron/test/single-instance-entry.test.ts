// ============================================================
// Guard: main entry must take the single-instance lock before
// starting Application. Without it, two Look processes share
// LOOK_HOME and overwrite projects.json / ui-settings.json.
// ============================================================

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const entry = readFileSync(resolve(__dirname, "../src/main/index.ts"), "utf8");

describe("single-instance entry wiring", () => {
	it("calls requestSingleInstanceLock before importing Application", () => {
		const lockAt = entry.indexOf("requestSingleInstanceLock");
		const importAt = entry.indexOf('import("./application.js")');
		expect(lockAt).toBeGreaterThanOrEqual(0);
		expect(importAt).toBeGreaterThan(lockAt);
	});

	it("registers a second-instance handler that focuses an existing window", () => {
		expect(entry).toMatch(/second-instance/);
		expect(entry).toMatch(/focusExistingLookWindow/);
	});

	it("quits when the lock is not acquired", () => {
		expect(entry).toMatch(/shouldQuitAsSecondaryInstance/);
		expect(entry).toMatch(/app\.quit\s*\(/);
	});
});
