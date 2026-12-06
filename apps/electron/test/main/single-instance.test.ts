import { describe, expect, it, vi } from "vitest";
import { focusExistingLookWindow, shouldQuitAsSecondaryInstance } from "../../src/main/system/single-instance.js";

describe("shouldQuitAsSecondaryInstance", () => {
	it("quits when the lock was not acquired (past dual-instance overwrite)", () => {
		expect(shouldQuitAsSecondaryInstance(false)).toBe(true);
		expect(shouldQuitAsSecondaryInstance(true)).toBe(false);
	});
});

describe("focusExistingLookWindow", () => {
	it("no-ops when no window exists yet", () => {
		expect(focusExistingLookWindow([])).toBe(false);
	});

	it("restores a minimized window then shows and focuses it", () => {
		const window = {
			isMinimized: vi.fn(() => true),
			restore: vi.fn(),
			show: vi.fn(),
			focus: vi.fn(),
		};
		expect(focusExistingLookWindow([window])).toBe(true);
		expect(window.restore).toHaveBeenCalledOnce();
		expect(window.show).toHaveBeenCalledOnce();
		expect(window.focus).toHaveBeenCalledOnce();
	});

	it("skips restore when the window is already visible", () => {
		const window = {
			isMinimized: vi.fn(() => false),
			restore: vi.fn(),
			show: vi.fn(),
			focus: vi.fn(),
		};
		expect(focusExistingLookWindow([window])).toBe(true);
		expect(window.restore).not.toHaveBeenCalled();
		expect(window.show).toHaveBeenCalledOnce();
		expect(window.focus).toHaveBeenCalledOnce();
	});
});
