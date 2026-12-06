// ============================================================
// Guard: production code must not call createAgentSessionServices.
//
// Past mistake: SDK createAgentSessionServices runs modelRuntime.refresh()
// per call and joins in-flight network catalog refreshes, stalling every
// session init. Look assembles services via DefaultResourceLoader +
// createAgentSessionFromServices instead (runtime-factory.ts). Agents were
// only told this in AGENTS.md prose; this scan makes the symbol fail CI.
// Tests may still import it for SDK alignment fixtures.
// ============================================================

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(__dirname, "../../..");
const mainSrc = resolve(repositoryRoot, "apps/electron/src/main");

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sourceFiles(path);
		return /\.(ts|tsx|mts|cts)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
	});
}

/** Strip block + line comments so explanatory mentions do not count. */
function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function offenders(dir: string): string[] {
	return sourceFiles(dir).flatMap((file) => {
		const code = withoutComments(readFileSync(file, "utf8"));
		return /\bcreateAgentSessionServices\b/.test(code) ? [relative(repositoryRoot, file)] : [];
	});
}

describe("createAgentSessionServices ban", () => {
	it("scans a non-empty main tree", () => {
		expect(sourceFiles(mainSrc).length).toBeGreaterThan(20);
	});

	it("apps/electron/src/main does not reference createAgentSessionServices in code", () => {
		expect(offenders(mainSrc)).toEqual([]);
	});

	it("runtime-factory still uses createAgentSessionFromServices", () => {
		const source = readFileSync(resolve(mainSrc, "session/runtime/runtime-factory.ts"), "utf8");
		expect(source).toMatch(/\bcreateAgentSessionFromServices\b/);
		expect(source).toMatch(/\bDefaultResourceLoader\b/);
	});
});
