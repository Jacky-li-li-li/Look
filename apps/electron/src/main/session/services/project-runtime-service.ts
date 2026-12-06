// ============================================================
// ProjectRuntimeService — project onboarding and trust reloads
//
// Owns project creation and trust changes that touch live runtimes.
// Keeps SessionRuntimeManager from owning project/runtime cross-cutting
// concerns.
// ============================================================

import fs, { existsSync } from "node:fs";
import type { ProjectInfo } from "@look/shared/types";
import type { ProjectService } from "../../projects/project-service.js";
import { isSensitivePath } from "../../security/sensitive-paths.js";
import type { ManagedSessionRegistry } from "../runtime/runtime-registry.js";
import type { SessionCatalog } from "./session-catalog.js";

export interface ProjectRuntimeServiceDependencies {
	projectService: ProjectService;
	sessionCatalog: Pick<SessionCatalog, "replace">;
	runtimeRegistry: Pick<ManagedSessionRegistry, "values">;
}

export class ProjectRuntimeService {
	/** 信任授予回调（MCP 预热重踢挂点，composition 装配时注入）。 */
	private onProjectTrusted: ((projectId: string, cwd: string) => void) | null = null;

	constructor(private readonly deps: ProjectRuntimeServiceDependencies) {}

	setOnProjectTrusted(cb: ((projectId: string, cwd: string) => void) | null): void {
		this.onProjectTrusted = cb;
	}

	async createProject(cwd: string, name?: string): Promise<{ project: ProjectInfo; isDuplicate: boolean }> {
		if (!existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
			throw new Error(`Project path is not a directory: ${cwd}`);
		}
		const canonicalCwd = fs.realpathSync(cwd);
		// Project roots become the file:write allowlist. Registering ~/.ssh (or
		// LOOK_HOME) would re-expose those paths to the renderer.
		if (isSensitivePath(canonicalCwd)) {
			throw new Error("Project path is in a protected location");
		}
		const existing = this.deps.projectService.findByCwd(canonicalCwd);
		if (existing) {
			return { project: existing, isDuplicate: true };
		}

		const project = this.deps.projectService.createProjectRecord(canonicalCwd, name);
		this.deps.sessionCatalog.replace(project.id, []);
		this.deps.projectService.saveProjects();
		return { project, isDuplicate: false };
	}

	async setProjectTrust(projectId: string, trusted: boolean): Promise<void> {
		const project = this.deps.projectService.getProjectInfo(projectId);
		if (!project?.valid) throw new Error(`Project ${projectId} not found`);
		this.deps.projectService.setTrust(projectId, trusted);
		// 信任授予前 MCP 预热跳过了项目级 .look/mcp.json；现在重踢加载。
		if (trusted) this.onProjectTrusted?.(projectId, project.cwd);
		const reloadPromises: Promise<void>[] = [];
		for (const managed of this.deps.runtimeRegistry.values()) {
			if (managed.cwd !== project.cwd) continue;
			reloadPromises.push(
				(async () => {
					managed.session.settings.setProjectTrusted(trusted);
					await managed.session.reload();
				})(),
			);
		}
		await Promise.all(reloadPromises);
	}
}
