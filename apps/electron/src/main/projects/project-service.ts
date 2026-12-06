// ============================================================
// ProjectService — project CRUD, persistence, and trust management
//
// Extracted from SessionRuntimeManager. Owns the project index,
// persistent storage (projects.json), and trust decision logic.
//
// Methods that cross into session/runtime territory (setActiveProject,
// deleteProject, executeDeleteProject, setProjectTrust) remain in
// SRT and delegate pure-project operations to this service.
// ============================================================

import fs, { existsSync, mkdirSync } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";
import { hasTrustRequiringProjectResources, type ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import {
	getDefaultWorkspaceCwd,
	getProjectsIndexPath,
	getWorkspaceDir,
	getWorkspacesDir,
} from "@look/shared/look-storage";
import { DEFAULT_PROJECT_ID, type ProjectInfo } from "@look/shared/types";
import { v4 as uuidv4 } from "uuid";
import { backupCorruptFile, writeJsonFile } from "../utils/atomic-writer.js";

function isProjectsIndex(value: unknown): value is { projects: ProjectInfo[] } {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		Array.isArray((value as { projects?: unknown }).projects)
	);
}

export class ProjectService {
	private readonly projects = new Map<string, ProjectInfo>();
	private readonly projectsIndexPath: string;
	private activeProjectId: string | null = null;
	private projectsLoadedResolve!: () => void;
	private readonly projectsLoaded = new Promise<void>((resolve) => {
		this.projectsLoadedResolve = resolve;
	});

	constructor(
		private readonly trustStore: ProjectTrustStore,
		private readonly globalSettingsManager: SettingsManager,
	) {
		this.projectsIndexPath = getProjectsIndexPath();
	}

	/**
	 * Resolves once the persisted project index has finished loading at
	 * startup. Lets IPC handlers wait for real data instead of answering
	 * with an empty list while boot is still in flight.
	 */
	whenProjectsLoaded(): Promise<void> {
		return this.projectsLoaded;
	}

	// ── Persistence ──
	/** Load projects from the persisted index. Does NOT scan for orphans —
	 *  call {@link recoverOrphanedProjects} separately so it can run off the
	 *  startup critical path.
	 */
	async loadProjects(): Promise<ProjectInfo[]> {
		try {
			const indexExists = await fsp.access(this.projectsIndexPath).then(
				() => true,
				() => false,
			);
			if (indexExists) {
				let raw: { projects: ProjectInfo[] } | null = null;
				try {
					const parsed: unknown = JSON.parse(await fsp.readFile(this.projectsIndexPath, "utf8"));
					if (!isProjectsIndex(parsed)) {
						throw new Error("unexpected projects.json shape");
					}
					raw = parsed;
				} catch (error) {
					// Backup before rebuild. Otherwise ensureDefaultProject → saveProjects
					// would overwrite every bookmark with "default project only".
					// Parse success is not enough: `{}` or `{projects: "nope"}` must
					// also be backed up, or the next save destroys the only copy.
					const backupPath = backupCorruptFile(this.projectsIndexPath);
					console.error(`[Look] projects.json is corrupt${backupPath ? ` (backup: ${backupPath})` : ""}:`, error);
				}
				if (raw) {
					const items = raw.projects;
					const seenCwds = new Set<string>();
					for (const item of items) {
						let valid = false;
						let cwd = item.cwd;
						if (item.id === DEFAULT_PROJECT_ID) {
							valid = true;
						} else {
							try {
								await fsp.access(cwd);
								const stat = await fsp.stat(cwd);
								valid = stat.isDirectory();
								if (valid) cwd = await fsp.realpath(cwd);
							} catch {
								valid = false;
							}
						}
						const info: ProjectInfo = { ...item, cwd, valid };
						if (seenCwds.has(info.cwd)) continue;
						seenCwds.add(info.cwd);
						this.projects.set(info.id, info);
					}
					this.saveProjects();
				}
			}
		} catch (error) {
			console.error("[Look] Failed to load projects:", error);
		}

		this.ensureDefaultProject();
		this.projectsLoadedResolve();

		return this.listProjects();
	}

	/**
	 * Walk ~/.look/workspaces/ and migrate every workspace directory to a
	 * stable path keyed by `projectId` instead of the mutable project name.
	 *
	 * For each directory we read the `cwd` from the first `session` event in the
	 * most recent jsonl. If the cwd matches a known project we rename the
	 * directory to `workspaces/<projectId>/`. If it does not match we create an
	 * orphan project (de-dupe by cwd) and rename to `workspaces/<orphanId>/`.
	 *
	 * Conflicts (target directory already exists) are resolved by merging
	 * session/subsession files so data is not lost.
	 *
	 * @returns true if any directory was migrated or any orphan project created.
	 */
	async recoverOrphanedProjects(): Promise<boolean> {
		const workspacesDir = getWorkspacesDir();
		if (!existsSync(workspacesDir)) return false;

		const projectByCwd = new Map<string, ProjectInfo>();
		for (const info of this.projects.values()) {
			projectByCwd.set(info.cwd, info);
		}

		let entries: string[];
		try {
			entries = (await fsp.readdir(workspacesDir)).filter((n) => {
				const full = path.join(workspacesDir, n);
				try {
					return fs.statSync(full).isDirectory();
				} catch {
					return false;
				}
			});
		} catch {
			return false;
		}

		let changed = false;
		for (const name of entries) {
			const sourceDir = path.join(workspacesDir, name);
			if (!existsSync(path.join(sourceDir, "sessions"))) continue;

			const cwd = await readFirstSessionCwd(sourceDir);
			if (!cwd) continue;
			if (!existsSync(cwd)) continue;

			let canonicalCwd: string;
			try {
				canonicalCwd = await fsp.realpath(cwd);
			} catch {
				canonicalCwd = cwd;
			}

			let project = projectByCwd.get(canonicalCwd);
			let isOrphan = false;
			if (!project) {
				// A migrated workspace dir is named after its projectId (8-hex),
				// which is meaningless as a display name — fall back to the
				// cwd basename so a lost projects.json recovers readable names.
				const recoveredName = /^[0-9a-f]{8}$/.test(name) ? path.basename(canonicalCwd) || name : name;
				project = {
					id: uuidv4().slice(0, 8),
					name: recoveredName,
					cwd: canonicalCwd,
					createdAt: Date.now(),
					valid: true,
				};
				this.projects.set(project.id, project);
				projectByCwd.set(canonicalCwd, project);
				isOrphan = true;
				changed = true;
				console.log(`[Look] Recovered orphaned project "${recoveredName}" (cwd: ${canonicalCwd})`);
			}

			const targetDir = getWorkspaceDir(project.id);
			if (sourceDir === targetDir) continue;

			if (existsSync(targetDir)) {
				await this.mergeWorkspaceDirs(sourceDir, targetDir);
			} else {
				await fsp.rename(sourceDir, targetDir);
			}
			if (!isOrphan) {
				changed = true;
				console.log(`[Look] Migrated workspace for "${project.name}" to ${targetDir}`);
			}
		}

		if (changed) this.saveProjects();
		return changed;
	}

	/**
	 * Move session/subsession files from `sourceDir` into `targetDir`, renaming
	 * on collision so no JSONL is overwritten. Empty source subdirectories are
	 * removed after a successful merge.
	 */
	private async mergeWorkspaceDirs(sourceDir: string, targetDir: string): Promise<void> {
		for (const sub of ["sessions", "subsessions"]) {
			const sourceSub = path.join(sourceDir, sub);
			const targetSub = path.join(targetDir, sub);
			if (!existsSync(sourceSub)) continue;
			fs.mkdirSync(targetSub, { recursive: true });

			let files: string[];
			try {
				files = await fsp.readdir(sourceSub);
			} catch {
				continue;
			}

			for (const file of files) {
				const sourceFile = path.join(sourceSub, file);
				const stat = await fsp.stat(sourceFile).catch(() => null);
				if (!stat?.isFile()) continue;

				let targetFile = path.join(targetSub, file);
				if (existsSync(targetFile)) {
					const ext = path.extname(file);
					const base = path.basename(file, ext);
					targetFile = path.join(targetSub, `${base}-${Date.now()}${ext}`);
				}
				await fsp.rename(sourceFile, targetFile);
			}
		}

		// Remove the now-empty source directory tree if possible.
		await fsp.rm(sourceDir, { recursive: true, force: true }).catch(() => {});
	}

	ensureDefaultProject(): void {
		if (this.projects.has(DEFAULT_PROJECT_ID)) return;
		const cwd = getDefaultWorkspaceCwd();
		mkdirSync(cwd, { recursive: true });
		const project: ProjectInfo = {
			id: DEFAULT_PROJECT_ID,
			name: "默认工作区",
			cwd,
			createdAt: Date.now(),
			valid: true,
		};
		this.projects.set(project.id, project);
		this.saveProjects();
	}

	saveProjects(): void {
		const projects = Array.from(this.projects.values()).map(({ valid: _valid, ...project }) => project);
		writeJsonFile(this.projectsIndexPath, { projects }, 2);
	}

	// ── Queries ──

	listProjects(): ProjectInfo[] {
		return Array.from(this.projects.values()).sort((a, b) => {
			if (a.valid !== b.valid) return a.valid ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
	}

	getProjectInfo(projectId: string): ProjectInfo | null {
		return this.projects.get(projectId) ?? null;
	}

	getActiveProject(): ProjectInfo | null {
		return this.activeProjectId ? (this.projects.get(this.activeProjectId) ?? null) : null;
	}

	getActiveProjectCwd(): string {
		const project = this.getActiveProject();
		if (!project) throw new Error("No active project. Select a project folder first.");
		if (!project.valid) throw new Error(`Project path does not exist: ${project.cwd}`);
		return project.cwd;
	}

	getProjectRoot(): string {
		return this.getActiveProjectCwd();
	}

	get activeId(): string | null {
		return this.activeProjectId;
	}

	/** 项目激活变化回调（预热等后台任务挂点）。 */
	private onActiveProjectChanged: ((projectId: string | null) => void) | null = null;

	setActiveId(id: string | null): void {
		const changed = this.activeProjectId !== id;
		this.activeProjectId = id;
		// 项目激活总闸：所有切换路径（启动恢复/点选/跨项目切会话/新建会话/
		// 删除回退）都经过这里。激活变化时通知订阅方做后台预热（MCP 连接），
		// 让首个会话创建不付冷启动成本。
		if (changed) this.onActiveProjectChanged?.(id);
	}

	setOnActiveProjectChanged(cb: ((projectId: string | null) => void) | null): void {
		this.onActiveProjectChanged = cb;
	}

	// ── CRUD ──

	createProjectRecord(cwd: string, name?: string): ProjectInfo {
		const canonicalCwd = fs.realpathSync(cwd);
		const existing = Array.from(this.projects.values()).find((p) => p.cwd === canonicalCwd);
		if (existing) return existing;

		let finalName = name?.trim() || path.basename(canonicalCwd);
		const names = new Set(Array.from(this.projects.values()).map((p) => p.name));
		for (let suffix = 2; names.has(finalName); suffix++)
			finalName = `${name || path.basename(canonicalCwd)} (${suffix})`;

		const project: ProjectInfo = {
			id: uuidv4().slice(0, 8),
			name: finalName,
			cwd: canonicalCwd,
			createdAt: Date.now(),
			valid: true,
		};
		this.projects.set(project.id, project);
		this.saveProjects();
		return project;
	}

	findByCwd(cwd: string): ProjectInfo | undefined {
		return Array.from(this.projects.values()).find((p) => p.cwd === cwd);
	}

	renameProject(projectId: string, name: string): boolean {
		const project = this.projects.get(projectId);
		const trimmed = name.trim().slice(0, 64);
		if (!project || !trimmed) return false;
		project.name = trimmed;
		this.saveProjects();
		return true;
	}

	removeProject(projectId: string): void {
		if (projectId === DEFAULT_PROJECT_ID) return;
		this.projects.delete(projectId);
	}

	// ── Trust ──

	/**
	 * True when the project directory contains Look project-local resources
	 * that must be gated by project trust. pi's SDK only knows about `.pi` and
	 * `.agents/skills`; Look adds `.look/mcp.json` (project-level MCP servers,
	 * which can spawn arbitrary stdio commands). Without this, a project that
	 * only ships a `.look/mcp.json` would be loaded unconditionally — even
	 * after the user clicks "Do Not Trust".
	 */
	hasTrustRequiringLookResources(cwd: string): boolean {
		return existsSync(path.join(cwd, ".look", "mcp.json"));
	}

	private hasTrustRequiringResources(cwd: string): boolean {
		return hasTrustRequiringProjectResources(cwd) || this.hasTrustRequiringLookResources(cwd);
	}

	getProjectTrustStatus(projectId: string): {
		requiresTrust: boolean;
		decision: boolean | null;
		shouldAsk: boolean;
	} {
		const project = this.projects.get(projectId);
		if (!project?.valid || !this.hasTrustRequiringResources(project.cwd)) {
			return { requiresTrust: false, decision: true, shouldAsk: false };
		}
		const decision = this.trustStore.get(project.cwd);
		return {
			requiresTrust: true,
			decision,
			shouldAsk: decision === null && this.globalSettingsManager.getDefaultProjectTrust() === "ask",
		};
	}

	setTrust(projectId: string, trusted: boolean): void {
		const project = this.projects.get(projectId);
		if (!project?.valid) throw new Error(`Project ${projectId} not found`);
		this.trustStore.set(project.cwd, trusted);
	}

	resolveProjectTrust(cwd: string): boolean {
		if (!this.hasTrustRequiringResources(cwd)) return true;
		const saved = this.trustStore.get(cwd);
		if (saved !== null) return saved;
		return this.globalSettingsManager.getDefaultProjectTrust() === "always";
	}

	has(projectId: string): boolean {
		return this.projects.has(projectId);
	}
}

/**
 * Walk the `sessions/` directory of a workspace and return the `cwd` from the
 * first `session` event found in the most recently modified jsonl file.
 * Returns `null` if no session jsonl exists or no `cwd` is recoverable.
 */
async function readFirstSessionCwd(workspaceDir: string): Promise<string | null> {
	const sessionsDir = path.join(workspaceDir, "sessions");
	if (!existsSync(sessionsDir)) return null;

	let jsonls: string[];
	try {
		jsonls = (await fsp.readdir(sessionsDir)).filter((f) => f.endsWith(".jsonl"));
	} catch {
		return null;
	}
	if (jsonls.length === 0) return null;

	const stats = await Promise.all(
		jsonls.map(async (file) => {
			try {
				return { file, mtimeMs: (await fsp.stat(path.join(sessionsDir, file))).mtimeMs };
			} catch {
				return { file, mtimeMs: 0 };
			}
		}),
	);
	stats.sort((a, b) => b.mtimeMs - a.mtimeMs);

	try {
		const content = await fsp.readFile(path.join(sessionsDir, stats[0].file), "utf8");
		const firstLine = content.split("\n", 1)[0].trim();
		if (!firstLine) return null;
		const obj = JSON.parse(firstLine);
		return obj && obj.type === "session" && typeof obj.cwd === "string" ? obj.cwd : null;
	} catch {
		return null;
	}
}
