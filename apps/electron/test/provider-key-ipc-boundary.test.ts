// ============================================================
// Behavioral probes: provider keys stay masked / configured-only
// across the IPC-facing surface (including shared:import re-export).
//
// These assert outcomes, not "file mentions function name".
// ============================================================

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { maskSecret } from "@look/shared/secret-mask";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvokeDispatcher } from "../src/main/ipc/invoke-context.js";
import { settingsRouter } from "../src/main/ipc/routers/settings-router.js";
import { getProviderSettings } from "../src/main/models/model-queries.js";
import { CustomProvidersStore } from "../src/main/settings/custom-providers.js";
import { makeMockContext } from "./helpers/ipc-test-helpers.js";

const PLAIN = "sk-live-plaintext-key-ABCDEFGH";

describe("provider key IPC boundary", () => {
	it("getProviderSettings masks custom provider apiKey (never returns plaintext)", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-key-ipc-"));
		try {
			const modelsPath = path.join(dir, "models.json");
			const customProvidersPath = path.join(dir, "custom-providers.json");
			fs.writeFileSync(modelsPath, JSON.stringify({ providers: {} }, null, 2));
			const creds = new InMemoryCredentialStore();
			const mr = await ModelRuntime.create({ credentials: creds, modelsPath });
			const registry = new ModelRegistry(mr);
			const store = new CustomProvidersStore(mr, customProvidersPath);
			store.add({
				name: "acme",
				baseUrl: "https://api.acme.test/v1",
				api: "openai-completions",
				apiKey: PLAIN,
				models: [{ id: "m1" }],
			});

			const result = getProviderSettings(registry, store);
			const acme = result.customProviders.find((p) => p.name === "acme");
			expect(acme).toBeDefined();
			expect(acme!.apiKey).toBe(maskSecret(PLAIN));
			expect(acme!.apiKey).not.toBe(PLAIN);
			expect(store.list().find((p) => p.name === "acme")?.apiKey).toBe(PLAIN);
			expect(result.customStats.configured).toBe(1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("settings:list-custom-providers returns masked apiKey only", async () => {
		const list = vi.fn(() => [
			{
				name: "acme",
				baseUrl: "https://api.acme.test/v1",
				api: "openai-completions" as const,
				apiKey: PLAIN,
				models: [{ id: "m1" }],
			},
		]);
		const dispatcher = new InvokeDispatcher();
		const ctx = makeMockContext({
			model: {
				runtime: { refresh: vi.fn(async () => ({ errors: new Map() })) } as never,
				registry: {} as never,
				credentials: {} as never,
				customProviders: { list, update: vi.fn(), add: vi.fn(), remove: vi.fn() } as never,
			},
		});
		dispatcher.install(settingsRouter, ctx);

		const result = (await dispatcher.dispatch({ type: "settings:list-custom-providers" } as never)) as {
			success: boolean;
			providers: Array<{ apiKey?: string }>;
		};
		expect(result.success).toBe(true);
		expect(result.providers[0]?.apiKey).toBe(maskSecret(PLAIN));
		expect(result.providers[0]?.apiKey).not.toBe(PLAIN);
	});

	it("settings:update-custom-provider ignores masked apiKey patches", async () => {
		const update = vi.fn();
		const dispatcher = new InvokeDispatcher();
		const ctx = makeMockContext({
			model: {
				runtime: { refresh: vi.fn(async () => ({ errors: new Map() })) } as never,
				registry: {} as never,
				credentials: {} as never,
				customProviders: { list: vi.fn(() => []), update, add: vi.fn(), remove: vi.fn() } as never,
			},
		});
		dispatcher.install(settingsRouter, ctx);

		await dispatcher.dispatch({
			type: "settings:update-custom-provider",
			payload: { name: "acme", patch: { apiKey: maskSecret(PLAIN), baseUrl: "https://api.acme.test/v2" } },
		} as never);

		expect(update).toHaveBeenCalledTimes(1);
		const [, patch] = update.mock.calls[0];
		expect(patch.baseUrl).toBe("https://api.acme.test/v2");
		expect(patch.apiKey).toBeUndefined();
	});
});

describe("shared:import sensitive re-export", () => {
	const projectId = "proj-import-sensitive";
	let tempDir = "";
	let homeDir = "";
	let lookHome = "";
	let sharedDir = "";
	let service: import("../src/main/workspace/workspace-file-service.js").WorkspaceFileService;

	beforeEach(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "look-shared-imp-"));
		homeDir = path.join(tempDir, "home");
		lookHome = path.join(homeDir, ".look");
		fs.mkdirSync(path.join(homeDir, ".ssh"), { recursive: true });
		fs.mkdirSync(lookHome, { recursive: true });
		fs.writeFileSync(path.join(homeDir, ".ssh", "id_rsa"), "SECRET_PRIVATE_KEY\n");
		fs.writeFileSync(path.join(lookHome, "auth.json"), JSON.stringify({ openai: PLAIN }));
		fs.writeFileSync(path.join(homeDir, "ok.txt"), "safe\n");
		vi.stubEnv("HOME", homeDir);
		vi.stubEnv("LOOK_HOME", lookHome);
		vi.resetModules();

		const [{ WorkspaceFileService }, { getProjectSharedDir }] = await Promise.all([
			import("../src/main/workspace/workspace-file-service.js"),
			import("@look/shared/look-storage"),
		]);
		service = new WorkspaceFileService();
		sharedDir = getProjectSharedDir(projectId);
		fs.mkdirSync(sharedDir, { recursive: true });
	});

	afterEach(async () => {
		await service?.dispose();
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("rejects importing ~/.ssh into shared (blocks two-step leak)", async () => {
		await expect(service.importToShared(projectId, [path.join(homeDir, ".ssh", "id_rsa")])).rejects.toThrow(
			/sensitive location/,
		);
		expect(fs.existsSync(path.join(sharedDir, "id_rsa"))).toBe(false);
	});

	it("rejects importing LOOK_HOME/auth.json into shared", async () => {
		await expect(service.importToShared(projectId, [path.join(lookHome, "auth.json")])).rejects.toThrow(
			/sensitive location/,
		);
		expect(fs.existsSync(path.join(sharedDir, "auth.json"))).toBe(false);
	});

	it("rejects importing via symlink that resolves into a sensitive path", async () => {
		const link = path.join(homeDir, "not-secret.txt");
		fs.symlinkSync(path.join(homeDir, ".ssh", "id_rsa"), link);
		await expect(service.importToShared(projectId, [link])).rejects.toThrow(/sensitive location/);
		expect(fs.existsSync(path.join(sharedDir, "not-secret.txt"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, "id_rsa"))).toBe(false);
	});

	it("still allows ordinary home files into shared", async () => {
		await service.importToShared(projectId, [path.join(homeDir, "ok.txt")]);
		expect(fs.readFileSync(path.join(sharedDir, "ok.txt"), "utf8")).toBe("safe\n");
	});

	it("rejects importing $HOME itself even when LOOK_HOME is inside home", async () => {
		await expect(service.importToShared(projectId, [homeDir])).rejects.toThrow(/sensitive location/);
		expect(fs.existsSync(path.join(sharedDir, ".ssh"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, "id_rsa"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, path.basename(homeDir)))).toBe(false);
	});

	it("rejects a symlink whose realpath is $HOME", async () => {
		const link = path.join(homeDir, "my-home");
		fs.symlinkSync(homeDir, link);
		await expect(service.importToShared(projectId, [link])).rejects.toThrow(/sensitive location/);
		expect(fs.existsSync(path.join(sharedDir, "my-home"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, ".ssh"))).toBe(false);
	});

	it("rejects a directory whose subtree contains a symlink into ~/.ssh", async () => {
		const docs = path.join(homeDir, "Documents");
		fs.mkdirSync(docs, { recursive: true });
		fs.writeFileSync(path.join(docs, "notes.txt"), "ok\n");
		fs.symlinkSync(path.join(homeDir, ".ssh"), path.join(docs, "keys"));
		await expect(service.importToShared(projectId, [docs])).rejects.toThrow(/sensitive location/);
		expect(fs.existsSync(path.join(sharedDir, "Documents"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, "keys"))).toBe(false);
	});

	it("still allows an ordinary directory with no sensitive descendants", async () => {
		const docs = path.join(homeDir, "Documents");
		fs.mkdirSync(docs, { recursive: true });
		fs.writeFileSync(path.join(docs, "notes.txt"), "ok\n");
		await service.importToShared(projectId, [docs]);
		expect(fs.readFileSync(path.join(sharedDir, "Documents", "notes.txt"), "utf8")).toBe("ok\n");
	});
});

describe("shared:import $HOME when LOOK_HOME is outside home", () => {
	const projectId = "proj-import-home-outside";
	let tempDir = "";
	let homeDir = "";
	let lookHome = "";
	let sharedDir = "";
	let service: import("../src/main/workspace/workspace-file-service.js").WorkspaceFileService;

	beforeEach(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "look-shared-home-out-"));
		homeDir = path.join(tempDir, "home");
		lookHome = path.join(tempDir, "look-home");
		fs.mkdirSync(path.join(homeDir, ".ssh"), { recursive: true });
		fs.mkdirSync(lookHome, { recursive: true });
		fs.writeFileSync(path.join(homeDir, ".ssh", "id_rsa"), "SECRET_PRIVATE_KEY\n");
		fs.writeFileSync(path.join(homeDir, "ok.txt"), "safe\n");
		vi.stubEnv("HOME", homeDir);
		vi.stubEnv("LOOK_HOME", lookHome);
		vi.resetModules();

		const [{ WorkspaceFileService }, { getProjectSharedDir }] = await Promise.all([
			import("../src/main/workspace/workspace-file-service.js"),
			import("@look/shared/look-storage"),
		]);
		service = new WorkspaceFileService();
		sharedDir = getProjectSharedDir(projectId);
		fs.mkdirSync(sharedDir, { recursive: true });
	});

	afterEach(async () => {
		await service?.dispose();
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("rejects importing $HOME and does not copy ~/.ssh into shared", async () => {
		await expect(service.importToShared(projectId, [homeDir])).rejects.toThrow(/sensitive location/);
		expect(fs.existsSync(path.join(sharedDir, ".ssh"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, "id_rsa"))).toBe(false);
		expect(fs.existsSync(path.join(sharedDir, path.basename(homeDir)))).toBe(false);
		expect(fs.readdirSync(sharedDir)).toEqual([]);
	});
});

describe("shared:import through a symlink-prefixed HOME", () => {
	const projectId = "proj-import-canon-prefix";
	let base = "";
	let homeDir = "";
	let lookHome = "";
	let sharedDir = "";
	let service: import("../src/main/workspace/workspace-file-service.js").WorkspaceFileService;

	beforeEach(async () => {
		base = fs.mkdtempSync(path.join(os.tmpdir(), "look-shared-canon-"));
		const realRoot = path.join(base, "real");
		const aliasRoot = path.join(base, "alias");
		fs.mkdirSync(path.join(realRoot, "home", ".ssh"), { recursive: true });
		fs.mkdirSync(path.join(realRoot, "home", ".look"), { recursive: true });
		fs.mkdirSync(path.join(realRoot, "home", "Documents"), { recursive: true });
		fs.writeFileSync(path.join(realRoot, "home", ".ssh", "id_rsa"), "SECRET_PRIVATE_KEY\n");
		fs.writeFileSync(path.join(realRoot, "home", "ok.txt"), "safe\n");
		fs.symlinkSync(realRoot, aliasRoot);
		homeDir = path.join(aliasRoot, "home");
		lookHome = path.join(homeDir, ".look");
		vi.stubEnv("HOME", homeDir);
		vi.stubEnv("LOOK_HOME", lookHome);
		vi.resetModules();

		const [{ WorkspaceFileService }, { getProjectSharedDir }] = await Promise.all([
			import("../src/main/workspace/workspace-file-service.js"),
			import("@look/shared/look-storage"),
		]);
		service = new WorkspaceFileService();
		sharedDir = getProjectSharedDir(projectId);
		fs.mkdirSync(sharedDir, { recursive: true });
	});

	afterEach(async () => {
		await service?.dispose();
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(base, { recursive: true, force: true });
	});

	it("rejects symlink-to-sensitive and subtree symlink when HOME is reached via a prefix symlink", async () => {
		expect(path.resolve(homeDir)).not.toBe(fs.realpathSync(homeDir));

		const link = path.join(homeDir, "not-secret.txt");
		fs.symlinkSync(path.join(homeDir, ".ssh", "id_rsa"), link);
		await expect(service.importToShared(projectId, [link])).rejects.toThrow(/sensitive location/);

		const homeLink = path.join(homeDir, "my-home");
		fs.symlinkSync(homeDir, homeLink);
		await expect(service.importToShared(projectId, [homeLink])).rejects.toThrow(/sensitive location/);

		const docs = path.join(homeDir, "Documents");
		fs.writeFileSync(path.join(docs, "notes.txt"), "ok\n");
		fs.symlinkSync(path.join(homeDir, ".ssh"), path.join(docs, "keys"));
		await expect(service.importToShared(projectId, [docs])).rejects.toThrow(/sensitive location/);

		await service.importToShared(projectId, [path.join(homeDir, "ok.txt")]);
		expect(fs.readFileSync(path.join(sharedDir, "ok.txt"), "utf8")).toBe("safe\n");
	});
});
