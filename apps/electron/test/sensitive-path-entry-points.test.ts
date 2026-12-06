// ============================================================
// Guard: absolute-path IPC entry points must share isSensitivePath.
//
// Past mistake: file:read got the sensitive boundary; attachment:import,
// project:create, and file:write did not. That left a two-step leak
// (register ~/.ssh as a project / import id_rsa as an attachment, then
// read it back). This scan fails if any required call site drops the
// import or the isSensitivePath(...) check.
// ============================================================

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(__dirname, "../../..");

const REQUIRED_CALL_SITES = [
	"apps/electron/src/main/session/services/attachment-service.ts",
	"apps/electron/src/main/session/services/project-runtime-service.ts",
	"apps/electron/src/main/ipc/routers/file-router.ts",
	"apps/electron/src/main/workspace/workspace-file-service.ts",
] as const;

describe("sensitive-path entry points", () => {
	it.each(REQUIRED_CALL_SITES)("%s imports and calls isSensitivePath", (relativePath) => {
		const source = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
		expect(source).toMatch(/isSensitivePath/);
		expect(source).toMatch(/from ["'].*sensitive-paths/);
		expect(source).toMatch(/\bisSensitivePath\s*\(/);
	});
});
