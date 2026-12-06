// ============================================================
// sensitive-paths 单元测试
// ============================================================

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 模块级缓存（getLookDir 读 look-storage 的 LOOK_DIR）——每次 beforeEach
// stub 后 resetModules + 动态 import，保证绑定到当前 LOOK_HOME。
async function loadSensitivePaths() {
	vi.resetModules();
	return import("../../src/main/security/sensitive-paths.js");
}

describe("isSensitivePath", () => {
	let tempHome: string;
	let lookHome: string;

	beforeEach(() => {
		tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "look-home-"));
		// LOOK_HOME 放在 home 内且为 dot 目录，复现真实 ~/.look 场景
		lookHome = path.join(tempHome, ".look");
		fs.mkdirSync(lookHome, { recursive: true });
		vi.stubEnv("HOME", tempHome);
		vi.stubEnv("LOOK_HOME", lookHome);
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(tempHome, { recursive: true, force: true });
	});

	it("rejects dot paths under home (credentials/config)", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		expect(isSensitivePath(path.join(tempHome, ".zshrc"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, ".ssh", "id_rsa"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, ".config", "gh", "hosts.yml"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, ".aws", "credentials"))).toBe(true);
	});

	it("allows ordinary non-dot paths under home", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		expect(isSensitivePath(path.join(tempHome, "Downloads"))).toBe(false);
		expect(isSensitivePath(path.join(tempHome, "Documents", "notes.txt"))).toBe(false);
		expect(isSensitivePath(path.join(tempHome, "Projects", "pi", "src"))).toBe(false);
	});

	it("rejects LOOK_HOME credential files even though LOOK_HOME is a dot dir", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		expect(isSensitivePath(path.join(lookHome, "auth.json"))).toBe(true);
		expect(isSensitivePath(path.join(lookHome, "models.json"))).toBe(true);
		expect(isSensitivePath(path.join(lookHome, "custom-providers.json"))).toBe(true);
		expect(isSensitivePath(path.join(lookHome, "im-bindings.json"))).toBe(true);
		expect(isSensitivePath(path.join(lookHome, "projects", "p1", "settings.json"))).toBe(true);
	});

	it("allows the project shared area inside LOOK_HOME", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		expect(isSensitivePath(path.join(lookHome, "shared", "p1", "notes.md"))).toBe(false);
		expect(isSensitivePath(path.join(lookHome, "shared"))).toBe(false);
	});

	it("rejects macOS Library persistence dirs on darwin", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		if (process.platform !== "darwin") return;
		expect(isSensitivePath(path.join(tempHome, "Library", "LaunchAgents", "evil.plist"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, "Library", "LaunchDaemons", "x.plist"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, "Library", "Preferences", "com.apple.x.plist"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, "Library", "Keychains"))).toBe(true);
		expect(isSensitivePath(path.join(tempHome, "Library", "Developer", "Xcode"))).toBe(false);
	});

	it("treats the home root itself as allowed (export target guard rejects it separately)", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		expect(isSensitivePath(tempHome)).toBe(false);
	});

	it("rejects paths outside home only when inside a sensitive root (e.g. another home)", async () => {
		const { isSensitivePath } = await loadSensitivePaths();
		const other = path.join(tempHome, "..", "other-user-home");
		expect(isSensitivePath(path.join(other, ".ssh", "id_rsa"))).toBe(false);
	});
});

describe("isHomeDirectory / containsSensitiveImportPath", () => {
	let tempHome: string;
	let lookHome: string;

	beforeEach(() => {
		tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "look-home-"));
		lookHome = path.join(tempHome, ".look");
		fs.mkdirSync(lookHome, { recursive: true });
		fs.mkdirSync(path.join(tempHome, ".ssh"), { recursive: true });
		fs.writeFileSync(path.join(tempHome, ".ssh", "id_rsa"), "SECRET\n");
		fs.mkdirSync(path.join(tempHome, "Documents"), { recursive: true });
		fs.writeFileSync(path.join(tempHome, "Documents", "notes.txt"), "ok\n");
		vi.stubEnv("HOME", tempHome);
		vi.stubEnv("LOOK_HOME", lookHome);
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(tempHome, { recursive: true, force: true });
	});

	it("treats the home directory itself as the home root", async () => {
		const { isHomeDirectory } = await loadSensitivePaths();
		expect(isHomeDirectory(tempHome)).toBe(true);
		expect(isHomeDirectory(path.join(tempHome, "Documents"))).toBe(false);
	});

	it("reports ~/.ssh as a sensitive descendant of $HOME", async () => {
		const { containsSensitiveImportPath } = await loadSensitivePaths();
		expect(await containsSensitiveImportPath(tempHome)).toBe(true);
	});

	it("reports a symlink to ~/.ssh under an otherwise safe directory", async () => {
		const { containsSensitiveImportPath } = await loadSensitivePaths();
		const docs = path.join(tempHome, "Documents");
		fs.symlinkSync(path.join(tempHome, ".ssh"), path.join(docs, "keys"));
		expect(await containsSensitiveImportPath(docs)).toBe(true);
	});

	it("detects sensitive paths through a symlink prefix (macOS /var stand-in)", async () => {
		// Reach the same home via an intermediate directory symlink so lexical
		// HOME (/alias/home) and realpath (/real/home) differ — the portable
		// stand-in for macOS `/var` vs `/private/var`. Without canonicalization
		// isInside / samePath return false and this assertion fails on Linux too.
		const base = fs.mkdtempSync(path.join(os.tmpdir(), "look-canon-prefix-"));
		const realRoot = path.join(base, "real");
		const aliasRoot = path.join(base, "alias");
		fs.mkdirSync(path.join(realRoot, "home", ".ssh"), { recursive: true });
		fs.mkdirSync(path.join(realRoot, "home", "Documents"), { recursive: true });
		fs.writeFileSync(path.join(realRoot, "home", ".ssh", "id_rsa"), "SECRET\n");
		fs.symlinkSync(realRoot, aliasRoot);
		const lexicalHome = path.join(aliasRoot, "home");
		const lookHomeViaAlias = path.join(lexicalHome, ".look");
		fs.mkdirSync(path.join(realRoot, "home", ".look"), { recursive: true });
		vi.stubEnv("HOME", lexicalHome);
		vi.stubEnv("LOOK_HOME", lookHomeViaAlias);
		try {
			const { containsSensitiveImportPath, isHomeDirectory, isSensitivePath } = await loadSensitivePaths();
			const realHome = fs.realpathSync(lexicalHome);
			expect(path.resolve(lexicalHome)).not.toBe(realHome);
			expect(isHomeDirectory(realHome)).toBe(true);
			expect(isSensitivePath(path.join(realHome, ".ssh", "id_rsa"))).toBe(true);
			const docs = path.join(lexicalHome, "Documents");
			fs.symlinkSync(path.join(lexicalHome, ".ssh"), path.join(docs, "keys"));
			expect(await containsSensitiveImportPath(docs)).toBe(true);
		} finally {
			fs.rmSync(base, { recursive: true, force: true });
		}
	});

	it("treats a dangling symlink into ~/.ssh as sensitive", async () => {
		const { containsSensitiveImportPath } = await loadSensitivePaths();
		const docs = path.join(tempHome, "Documents");
		const danglingTarget = path.join(tempHome, ".ssh", "missing-key");
		fs.symlinkSync(danglingTarget, path.join(docs, "dangling-key"));
		expect(await containsSensitiveImportPath(docs)).toBe(true);
	});

	it("allows an ordinary directory with no sensitive descendants", async () => {
		const { containsSensitiveImportPath } = await loadSensitivePaths();
		expect(await containsSensitiveImportPath(path.join(tempHome, "Documents"))).toBe(false);
	});
});
