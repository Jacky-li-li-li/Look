// Past mistake: EncryptedCredentialStore.readData fell back to {} on
// corrupt auth.json without backup, so the next modify() wiped keys.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	safeStorage: {
		isEncryptionAvailable: () => false,
		encryptString: (s: string) => Buffer.from(s),
		decryptString: (b: Buffer) => b.toString(),
	},
}));

describe("EncryptedCredentialStore corrupt auth.json", () => {
	let dir: string;
	let filePath: string;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-auth-corrupt-"));
		filePath = path.join(dir, "auth.json");
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it("backs up corrupt auth.json before falling back (past silent overwrite)", async () => {
		fs.writeFileSync(filePath, "{not-json", "utf8");
		const { EncryptedCredentialStore } = await import("../../src/main/security/secrets.js");
		const store = new EncryptedCredentialStore(filePath);
		expect(await store.read("openai")).toBeUndefined();
		const backups = fs.readdirSync(dir).filter((name) => name.startsWith("auth.json.corrupt-"));
		expect(backups).toHaveLength(1);
		expect(fs.readFileSync(path.join(dir, backups[0]!), "utf8")).toBe("{not-json");
		expect(fs.existsSync(filePath)).toBe(false);
	});
});
