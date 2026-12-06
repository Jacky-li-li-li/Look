import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("PromptStore corrupt rebuild does not overwrite SYSTEM.md", () => {
	let lookHome: string;
	const customSystem = "# my custom system prompt\nkeep this\n";

	beforeEach(() => {
		lookHome = fs.mkdtempSync(path.join(os.tmpdir(), "look-prompts-corrupt-"));
		vi.stubEnv("LOOK_HOME", lookHome);
		vi.resetModules();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(lookHome, { recursive: true, force: true });
	});

	async function constructStore() {
		vi.resetModules();
		const { PromptStore } = await import("../src/main/settings/prompt-store.js");
		return new PromptStore();
	}

	it("keeps a custom SYSTEM.md across a second PromptStore after corrupt prompts.json", async () => {
		fs.writeFileSync(path.join(lookHome, "prompts.json"), "{ not json");
		fs.writeFileSync(path.join(lookHome, "SYSTEM.md"), customSystem);

		await constructStore();

		const backups = fs.readdirSync(lookHome).filter((name) => name.startsWith("prompts.json.corrupt-"));
		expect(backups).toHaveLength(1);
		expect(fs.readFileSync(path.join(lookHome, backups[0]), "utf8")).toBe("{ not json");
		expect(fs.readFileSync(path.join(lookHome, "SYSTEM.md"), "utf8")).toBe(customSystem);

		const rebuilt = JSON.parse(fs.readFileSync(path.join(lookHome, "prompts.json"), "utf8"));
		expect(rebuilt.rebuiltFromCorrupt).toBe(true);

		await constructStore();

		expect(fs.readFileSync(path.join(lookHome, "SYSTEM.md"), "utf8")).toBe(customSystem);
		expect(JSON.parse(fs.readFileSync(path.join(lookHome, "prompts.json"), "utf8")).rebuiltFromCorrupt).toBe(true);
	});

	it("clears the guard and writes SYSTEM.md after an explicit setActive", async () => {
		fs.writeFileSync(path.join(lookHome, "prompts.json"), "{ not json");
		fs.writeFileSync(path.join(lookHome, "SYSTEM.md"), customSystem);

		const first = await constructStore();
		expect(fs.readFileSync(path.join(lookHome, "SYSTEM.md"), "utf8")).toBe(customSystem);

		expect(first.setActive("builtin-default")).toBe(true);
		const afterSet = fs.readFileSync(path.join(lookHome, "SYSTEM.md"), "utf8");
		expect(afterSet).not.toBe(customSystem);
		expect(
			JSON.parse(fs.readFileSync(path.join(lookHome, "prompts.json"), "utf8")).rebuiltFromCorrupt,
		).toBeUndefined();

		fs.writeFileSync(path.join(lookHome, "SYSTEM.md"), customSystem);
		await constructStore();
		expect(fs.readFileSync(path.join(lookHome, "SYSTEM.md"), "utf8")).not.toBe(customSystem);
	});
});
