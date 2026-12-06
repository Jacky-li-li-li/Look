// ============================================================
// Single-instance helpers — one Look process per LOOK_HOME
//
// Two instances sharing LOOK_HOME overwrite projects.json /
// ui-settings.json as whole files, and look:// OAuth callbacks
// only reach one process. Acquire the lock before any window or
// state write; the loser quits, the winner focuses its window.
// ============================================================

export type FocusableWindow = {
	isMinimized(): boolean;
	restore(): void;
	show(): void;
	focus(): void;
};

/** True when this process lost the lock and must exit immediately. */
export function shouldQuitAsSecondaryInstance(gotLock: boolean): boolean {
	return !gotLock;
}

/**
 * Restore / show / focus the first existing window.
 * Returns false when there is no window yet (startup race).
 */
export function focusExistingLookWindow(windows: readonly FocusableWindow[]): boolean {
	const window = windows[0];
	if (!window) return false;
	if (window.isMinimized()) window.restore();
	window.show();
	window.focus();
	return true;
}
