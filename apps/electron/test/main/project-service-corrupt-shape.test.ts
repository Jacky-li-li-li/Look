import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const makeSettingsManager = () =>
	({
		getDefaultProjectTrust: () => "ask",
		get: () => undefined,
		set: () => {},
	}) as unknown as import("@earendil-works/pi-coding-agent").SettingsManager;

const makeTrustStore = () =>
	({
		get: () => null,
		set: () => {},
	}) as unknown as import("@earendil-works/pi-coding-agent").ProjectTrustStore;

describe("ProjectService loadProjects backs up bad-shaped JSON", () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(path.join(tmpdir(), "look-projects-shape-"));
		vi.stubEnv("LOOK_HOME", tempDir);
		vi.resetModules();
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	async function loadWith(contents: string) {
		const indexPath = path.join(tempDir, "projects.json");
		await writeFile(indexPath, contents);
		const { ProjectService } = await import("../../src/main/projects/project-service.js");
		const { getProjectsIndexPath } = await import("@look/shared/look-storage");
		expect(getProjectsIndexPath()).toBe(indexPath);
		const service = new ProjectService(makeTrustStore(), makeSettingsManager());
		await service.loadProjects();
		return { service, indexPath };
	}

	async function corruptBackups(): Promise<string[]> {
		const names = await readdir(tempDir);
		return names.filter((name) => name.startsWith("projects.json.corrupt-")).sort();
	}

	it.each([
		["empty object", "{}"],
		["projects is a string", '{"projects":"nope"}'],
		["missing projects", '{"other":true}'],
		["projects is an object", '{"projects":{"id":"x"}}'],
	])("backs up %s before fallback", async (_label, contents) => {
		const { service, indexPath } = await loadWith(contents);
		const backups = await corruptBackups();
		expect(backups).toHaveLength(1);
		expect(await readFile(path.join(tempDir, backups[0]), "utf8")).toBe(contents);
		// Original was renamed; a new index is written with at least the default project.
		expect(JSON.parse(await readFile(indexPath, "utf8")).projects).toEqual(
			expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]),
		);
		expect(service.listProjects().length).toBeGreaterThan(0);
	});

	it("does not backup a valid projects array (including empty)", async () => {
		const { indexPath } = await loadWith('{"projects":[]}');
		expect(await corruptBackups()).toEqual([]);
		expect(JSON.parse(await readFile(indexPath, "utf8")).projects).toEqual(
			expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]),
		);
	});
});
