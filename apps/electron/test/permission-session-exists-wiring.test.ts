// ============================================================
// Guard: permission orchestrator must use draft-aware sessionExists.
//
// Past mistake: SessionControl/Messaging used CompositionBuilder.sessionExists
// (catalog + draftIndex + pending creation), but SessionPermissionOrchestrator
// used catalog-only. Draft-period / scheduled-task sessions then silently
// dropped permission mode changes such as "always".
// ============================================================

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SessionPermissionOrchestrator } from "../src/main/session/services/session-permission-orchestrator.js";

const uiPhase = readFileSync(resolve(__dirname, "../src/main/session/composition/builder-phases/ui.ts"), "utf8");

describe("permission sessionExists wiring", () => {
	it("wires SessionPermissionOrchestrator to b.sessionExists, not catalog-only", () => {
		const blockStart = uiPhase.indexOf("b.sessionPermissionOrchestrator = new SessionPermissionOrchestrator");
		expect(blockStart).toBeGreaterThanOrEqual(0);
		const block = uiPhase.slice(blockStart, blockStart + 600);
		expect(block).toMatch(/sessionExists:\s*\(sessionId\)\s*=>\s*b\.sessionExists\(sessionId\)/);
		expect(block).not.toMatch(/sessionCatalog["']\)\.get\(sessionId\)/);
	});

	it("applyMode no-ops when sessionExists is false (catalog-only past mistake)", async () => {
		const ensureRuntime = vi.fn();
		const setMode = vi.fn();
		const orchestrator = new SessionPermissionOrchestrator({
			host: {
				ensureRuntime,
				emitSessionUpdated: vi.fn(),
				sessionExists: vi.fn(() => false),
			},
			eventBus: { subscribe: vi.fn(() => () => {}) } as never,
			permissionService: {
				getMode: vi.fn(),
				setMode,
				persistIfDirty: vi.fn(),
			} as never,
			planService: {
				cancelInteractions: vi.fn(),
				capturePrePlanTools: vi.fn(),
				restrictToolsForPlan: vi.fn(),
				restorePrePlanTools: vi.fn(),
				persistToolSnapshotIfDirty: vi.fn(),
			} as never,
			userSettings: { getDefaultPermissionMode: vi.fn() } as never,
			modelRegistry: {} as never,
		});

		await orchestrator.applyMode("draft-session", "always", { internal: false, updateDefault: false });
		expect(ensureRuntime).not.toHaveBeenCalled();
		expect(setMode).not.toHaveBeenCalled();
	});
});
