// ============================================================
// Behavioral probes: engine surface is read-only until a real
// second adapter (e.g. Dsh) ships. No switch IPC, no product
// switch controls, production registers only pi.
// ============================================================

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { InvokeDispatcher } from "../src/main/ipc/invoke-context.js";
import * as routers from "../src/main/ipc/routers/index.js";
import { DEFAULT_ENGINE_ID, selectRuntimeEngine } from "../src/main/runtime-port/engine-selection.js";
import { PiAdapter } from "../src/main/runtime-port/pi-adapter.js";
import { makeMockContext } from "./helpers/ipc-test-helpers.js";

const electronRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(electronRoot, "../..");

function registeredInvokeTypes(): string[] {
	const dispatcher = new InvokeDispatcher();
	const ctx = makeMockContext();
	for (const router of Object.values(routers)) {
		if (typeof router === "function") dispatcher.install(router as Parameters<typeof dispatcher.install>[0], ctx);
	}
	return [...dispatcher.registeredTypes].sort();
}

describe("engine read-only surface", () => {
	it("LookAPI has no engine switch / set methods", () => {
		// Compile-time shape mirrored at runtime via a typed empty object key check
		// against the contract source (preload implements LookAPI).
		const ipcSource = readFileSync(resolve(repoRoot, "packages/shared/src/contracts/ipc.ts"), "utf8");
		expect(ipcSource).not.toMatch(/\b(setEngine|switchEngine|setRuntimeEngine|changeEngine)\s*\(/);
		expect(ipcSource).not.toMatch(/engine:\s*["']switch/);
	});

	it("no invoke channel registers an engine switch / set operation", () => {
		const types = registeredInvokeTypes();
		expect(types.length).toBeGreaterThan(10);
		const banned = types.filter((t) => /engine:(set|switch|select|change)|runtime-engine:(set|switch)/i.test(t));
		expect(banned).toEqual([]);
	});

	it("production composition root registers only the pi factory", () => {
		const src = readFileSync(
			resolve(electronRoot, "src/main/session/composition/builder-phases/extensions.ts"),
			"utf8",
		);
		expect(src).toMatch(/factories:\s*\{\s*pi:\s*\(\)\s*=>\s*piAdapter\s*\}/);
		expect(src).not.toMatch(/\bdsh\s*:/);
	});

	it("default selection is pi and unknown engines fall back without exposing a switch API", () => {
		const makePi = () =>
			new PiAdapter({
				factory: { create: vi.fn() },
				getRuntime: () => undefined,
				resolvePermission: () => true,
			});
		const r = selectRuntimeEngine({ requested: "dsh", factories: { pi: makePi }, warn: vi.fn() });
		expect(r.engineId).toBe(DEFAULT_ENGINE_ID);
		expect(r.fallbackReason).toBeTruthy();
	});

	it("renderer source has no engine-switch control wiring", () => {
		// Outcome: no renderer module wires a user control to an engine switch invoke.
		const out = execSync(
			"git grep -n -e setEngine -e switchEngine -e setRuntimeEngine -e 'engine:switch' -e 'engine:set' -- apps/electron/src/renderer || true",
			{ cwd: repoRoot, encoding: "utf8" },
		);
		expect(out.trim()).toBe("");
	});

	it("shipped UI/changelog strings do not claim Dsh is an optional switchable engine", () => {
		const changelog = readFileSync(resolve(electronRoot, "src/renderer/data/changelog.ts"), "utf8");
		// Allowed: past tense "default engine unchanged". Banned: product claim of optional/switchable Dsh.
		expect(changelog).not.toMatch(/optional execution base/i);
		expect(changelog).not.toMatch(/switchable engine/i);
		expect(changelog).not.toMatch(/\bDshAdapter\b/);
		expect(changelog).not.toMatch(/switch(?:ing)? (?:to |between )?Dsh/i);
	});
});
