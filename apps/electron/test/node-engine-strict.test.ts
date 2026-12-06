// ============================================================
// Guard: Node engine declaration must match what pi/tests need,
// and installs must fail on the wrong Node (engine-strict).
//
// Past mistake: engines/nvmrc said Node 20 while @earendil-works/pi-*
// required >=22.19.0, so local/CI/release disagreed and tests failed
// on the documented version. engines + .nvmrc were fixed; .npmrc
// engine-strict was still missing, so npm could still install on Node 20.
// ============================================================

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(__dirname, "../../..");

describe("Node engine-strict", () => {
	it("root .npmrc enables engine-strict", () => {
		const npmrc = readFileSync(resolve(repositoryRoot, ".npmrc"), "utf8");
		expect(npmrc).toMatch(/^\s*engine-strict\s*=\s*true\s*$/m);
	});

	it("package.json engines.node requires >=22.19.0", () => {
		const pkg = JSON.parse(readFileSync(resolve(repositoryRoot, "package.json"), "utf8")) as {
			engines?: { node?: string };
		};
		expect(pkg.engines?.node).toBe(">=22.19.0");
	});

	it(".nvmrc pins a 22.19+ version", () => {
		const nvmrc = readFileSync(resolve(repositoryRoot, ".nvmrc"), "utf8").trim();
		expect(nvmrc).toMatch(/^22\.(1[9]|[2-9]\d|[1-9]\d{2,})(\.|$)/);
	});
});
