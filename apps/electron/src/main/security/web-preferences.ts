import type { WebPreferences } from "electron";

export function createTrustedWindowWebPreferences(preloadPath: string): WebPreferences {
	return {
		preload: preloadPath,
		contextIsolation: true,
		nodeIntegration: false,
		sandbox: true,
		webSecurity: true,
	};
}
