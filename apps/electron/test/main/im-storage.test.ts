// ============================================================
// IM channel persistence tests
// ============================================================

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const fs = require("node:fs");
	const os = require("node:os");
	const path = require("node:path");
	return {
		lookDir: fs.mkdtempSync(path.join(os.tmpdir(), "look-im-storage-")),
	};
});

vi.mock("electron", () => ({
	safeStorage: {
		isEncryptionAvailable: () => true,
		encryptString: (secret: string) => Buffer.from(`enc:${secret}`),
		decryptString: (buffer: Buffer) => buffer.toString().replace(/^enc:/, ""),
	},
}));

vi.mock("@look/shared/look-storage", () => ({
	getLookDir: () => mocks.lookDir,
}));

import {
	decryptSecret,
	encryptSecret,
	loadBindings,
	loadChannels,
	saveChannels,
} from "../../src/main/im/im-storage.js";

describe("im-storage", () => {
	const channelsPath = join(mocks.lookDir, "im-channels.json");

	function cleanLookDir() {
		for (const name of readdirSync(mocks.lookDir)) {
			if (
				name === "im-channels.json" ||
				name === "im-bindings.json" ||
				name.startsWith("im-channels.json.corrupt-") ||
				name.startsWith("im-bindings.json.corrupt-")
			) {
				rmSync(join(mocks.lookDir, name), { force: true });
			}
		}
	}

	beforeEach(() => {
		cleanLookDir();
	});

	afterEach(() => {
		cleanLookDir();
	});

	it("returns an empty array when channels file does not exist", () => {
		expect(loadChannels()).toEqual([]);
	});

	it("round-trips channels through save and load", () => {
		const channels = [
			{
				provider: "feishu" as const,
				appId: "cli_xxx",
				appSecretEncrypted: "encrypted-secret",
				name: "Test Bot",
				enabled: true,
				createdAt: Date.now(),
			},
		];
		saveChannels(channels);
		const loaded = loadChannels();
		expect(loaded).toEqual(channels);
		expect(existsSync(channelsPath)).toBe(true);
	});

	it("encrypts and decrypts secrets", () => {
		const secret = "super-secret";
		const encrypted = encryptSecret(secret);
		expect("encrypted" in encrypted).toBe(true);

		const channel = {
			provider: "feishu" as const,
			appId: "cli_xxx",
			appSecretEncrypted: encrypted.encrypted,
			enabled: true,
			createdAt: 0,
		};
		expect(decryptSecret(channel)).toBe(secret);
	});

	it("falls back to plain storage when encryption fails", () => {
		const secret = "plain-secret";
		const channel = {
			provider: "feishu" as const,
			appId: "cli_xxx",
			appSecretPlain: secret,
			enabled: true,
			createdAt: 0,
		};
		expect(decryptSecret(channel)).toBe(secret);
	});

	it("backs up corrupt im-channels.json before falling back (past silent overwrite)", () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(channelsPath, "{not-json", "utf8");
		expect(loadChannels()).toEqual([]);
		const backups = readdirSync(mocks.lookDir).filter((name) => name.startsWith("im-channels.json.corrupt-"));
		expect(backups).toHaveLength(1);
		expect(readFileSync(join(mocks.lookDir, backups[0]!), "utf8")).toBe("{not-json");
		expect(existsSync(channelsPath)).toBe(false);
		warnSpy.mockRestore();
	});

	it("backs up non-array im-channels.json before resetting", () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(channelsPath, '{"not":"array"}', "utf8");
		expect(loadChannels()).toEqual([]);
		const backups = readdirSync(mocks.lookDir).filter((name) => name.startsWith("im-channels.json.corrupt-"));
		expect(backups).toHaveLength(1);
		warnSpy.mockRestore();
	});

	it("backs up corrupt im-bindings.json before falling back", () => {
		const bindingsPath = join(mocks.lookDir, "im-bindings.json");
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		writeFileSync(bindingsPath, "[[[", "utf8");
		expect(loadBindings()).toEqual([]);
		const backups = readdirSync(mocks.lookDir).filter((name) => name.startsWith("im-bindings.json.corrupt-"));
		expect(backups).toHaveLength(1);
		expect(readFileSync(join(mocks.lookDir, backups[0]!), "utf8")).toBe("[[[");
		warnSpy.mockRestore();
	});
});
