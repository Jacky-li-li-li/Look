import {
	type AgentSession,
	type AgentSessionEvent,
	type AgentSessionRuntime,
	SessionManager,
	type SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { ensureWorkspaceDir } from "@look/shared/look-storage";
import type { MainToRendererEvent, SessionSnapshotEnvelope } from "@look/shared/types";
import type { IPermissionService, IPlanService, ISessionScopeRegistry } from "../../core/contracts.js";
import { createPiSessionView } from "../../runtime-port/pi-session-view.js";
import type { AutoTitleService } from "../../services/auto-title.js";
import type { SubAgentRuntimeService } from "../../services/subagent-runtime.js";
import { withDeadline } from "../../utils/with-deadline.js";
import { DISPOSE_AWAIT_TIMEOUT_MS, SESSION_INIT_TIMEOUT_MS } from "../constants.js";
import type { SessionEventProcessor } from "../events/session-event-processor.js";
import type { SessionNotifier } from "../events/session-notifier.js";
import type { ActiveSessionSelection } from "../scope/active-session-selection.js";
import type { SessionPendingIntents } from "../scope/session-pending-intents.js";
import type { StoredSession } from "../services/session-catalog.js";
import type { SessionPermissionOrchestrator } from "../services/session-permission-orchestrator.js";
import type { SessionSubagentService } from "../services/session-subagent-service.js";
import type { SubAgentRegistry } from "../subagent-registry.js";
import type { RuntimeFactoryOptions, SessionRuntimeFactory } from "./runtime-factory.js";
import type { ManagedRuntime, RuntimeRegistry, RuntimeSessionBinding } from "./runtime-registry.js";

interface RuntimeLifecycleEvents {
	emit(event: MainToRendererEvent): void;
	emitSessionState(sessionId: string, reason?: SessionSnapshotEnvelope["reason"]): void;
	emitSessionList(projectId: string): void;
	emitProjectList(): void;
}

export interface RuntimeLifecycleCoordinatorOptions {
	runtimeFactory: Pick<SessionRuntimeFactory, "create">;
	runtimeRegistry: RuntimeRegistry;
	scopeRegistry: ISessionScopeRegistry;
	permissionService: Pick<
		IPermissionService,
		"restoreFromSession" | "cancelPending" | "persistIfDirty" | "disposeSession"
	>;
	planService: Pick<
		IPlanService,
		"restoreToolSnapshot" | "syncToolState" | "cancelInteractions" | "persistToolSnapshotIfDirty" | "disposeSession"
	>;
	sessionPermissionOrchestrator: Pick<SessionPermissionOrchestrator, "disposeSession">;
	subAgentRegistry: Pick<SubAgentRegistry, "hasPending" | "unregister">;
	subAgentRuntimeService: Pick<
		SubAgentRuntimeService,
		"finalizeSubSession" | "cancelSubSessionCleanup" | "finalizePendingChildren"
	>;
	autoTitleService: Pick<AutoTitleService, "dispose">;
	eventProcessor: Pick<SessionEventProcessor, "dispose">;
	sessionSubagentService: Pick<SessionSubagentService, "applyDefaultOnBind" | "clearSession">;
	sessionNotifier: Pick<SessionNotifier, "disposeSession">;
	selection: ActiveSessionSelection;
	getStoredSession(sessionId: string): StoredSession | undefined;
	/** 未落盘草稿会话（草稿索引），用于重启后恢复/激活。 */
	getDraft(sessionId: string): { cwd: string; projectId: string; name: string } | undefined;
	/** 会话模型兜底(新建/历史恢复/子会话统一入口,见 ensureSessionModel)。 */
	ensureSessionModel(session: AgentSession): Promise<void>;
	/** 挂起意图（模型/思考）：runtime 未就绪时用户的切换在此暂存，物化时消费。 */
	pendingIntents: Pick<SessionPendingIntents, "takeModel" | "takeThinkingLevel" | "clear">;
	/** modelKey（provider/model）→ SDK Model 解析（bind 时补应用挂起模型用）。 */
	resolveModel(modelKey: string): Parameters<AgentSession["setModel"]>[0] | undefined;
	/** runtime 绑定完成（含注册表登记）后回调：用于 flush 挂起消息等就绪后动作。 */
	onSessionBound?(managed: ManagedRuntime): void;
	/** 会话销毁/初始化失败后回调：用于丢弃挂起消息等随会话生灭的状态。 */
	onSessionDisposed?(sessionId: string): void;
	/**
	 * Phase 2: keep RuntimePortRegistry associated with the live session id.
	 * Called after bindRuntime and after a successful rebind when the id changes.
	 * Unbind stays on onSessionDisposed / dispose paths.
	 */
	associateRuntimePort?(sessionId: string): void;
	/** Optional cold-start fast path; runtime activation remains authoritative. */
	emitSessionPreview?(sessionId: string, stored: StoredSession): Promise<void>;
	openSessionManager(stored: StoredSession): SessionManager;
	handleSessionEvent(sessionId: string, event: AgentSessionEvent): Promise<void>;
	setActiveProjectId(projectId: string): void;
	getActiveProjectId(): string | null;
	refreshProjectSessions(projectId: string): Promise<unknown>;
	events: RuntimeLifecycleEvents;
}

function yieldToRenderer(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

/** Which bindings to clean up when `rebindRuntime` fails partway through. */
enum RebindErrorAction {
	/** Collision or cwd mismatch before the old binding was torn down — keep the new binding. */
	CleanupPrevious = "previous",
	/** `bindExtensions` failed on the new binding — rollback to the old one. */
	CleanupNext = "next",
}

/**
 * Owns every mutation of the live runtime registry and the lifecycle-bound
 * permission, plan, scope, subscription, and selection state around it.
 */
export class RuntimeLifecycleCoordinator {
	private readonly disposals = new Map<string, Promise<void>>();
	/**
	 * Sessions disposed while initialization was still in flight. After a
	 * dispose wait times out the registry has no entry yet; without a
	 * tombstone, a late bindRuntime would re-register a user-deleted session.
	 * bindRuntime consumes the tombstone and tears the late runtime down.
	 */
	private readonly disposedDuringInitialization = new Set<string>();
	private readonly creationTargets = new Map<string, { cwd: string; projectId: string }>();
	/** Latest activation request wins for selection and renderer-facing broadcasts. */
	private activationEpoch = 0;
	/** 最近一次向渲染端广播过 active project 的项目 id（用于 projectChanged 判定）。 */
	private lastBroadcastProjectId: string | null;

	constructor(private readonly options: RuntimeLifecycleCoordinatorOptions) {
		// 启动时内部 activeProjectId 与渲染端同步（由 project 路由恢复），以它为基线。
		this.lastBroadcastProjectId = options.getActiveProjectId();
	}

	async createManagedRuntime(
		cwd: string,
		sessionManager: SessionManager,
		projectId: string,
		createdAt = Date.now(),
		sessionStartEvent?: SessionStartEvent,
		factoryOptions?: RuntimeFactoryOptions,
	): Promise<ManagedRuntime> {
		const sessionId = sessionManager.getSessionId();
		const disposing = this.disposals.get(sessionId);
		if (disposing) await disposing;
		const existing = this.options.runtimeRegistry.get(sessionId);
		if (existing) {
			this.assertRuntimeTarget(existing, cwd, projectId);
			return existing;
		}
		const pendingTarget = this.creationTargets.get(sessionId);
		if (pendingTarget && (pendingTarget.cwd !== cwd || pendingTarget.projectId !== projectId)) {
			throw new Error(`Session ${sessionId} is already initializing for another project or cwd`);
		}
		const target = pendingTarget ?? { cwd, projectId };
		const ownsTarget = !pendingTarget;
		if (ownsTarget) this.creationTargets.set(sessionId, target);
		try {
			const managed = await this.options.runtimeRegistry.getOrCreate(sessionId, async () => {
				const runtime = await this.options.runtimeFactory.create(
					cwd,
					sessionManager,
					sessionStartEvent,
					this.applyPendingIntents(sessionId, factoryOptions),
				);
				try {
					return await this.bindRuntime(runtime, projectId, createdAt);
				} catch (error) {
					await this.discardFailedCreation(runtime);
					throw error;
				}
			});
			// 并发 dispose 竞态：disposeRuntime 可能在初始化期间到达——它会等待初始化
			// 完成后清理 registry 条目并 dispose runtime。若返回的 runtime 已被并发
			// dispose 清掉（registry 里不再是它），或 dispose 正在/即将进行，抛错
			// 而不是把已销毁的 runtime 交给调用方继续使用（调用方触碰
			// managed.runtime.session 会崩溃，且会留下幽灵引用）。
			if (this.disposals.has(sessionId) || this.options.runtimeRegistry.get(sessionId) !== managed) {
				const disposing = this.disposals.get(sessionId);
				if (disposing) await disposing;
				throw new Error(`Session ${sessionId} was disposed while its runtime was initializing`);
			}
			return managed;
		} finally {
			if (ownsTarget && this.creationTargets.get(sessionId) === target) {
				this.creationTargets.delete(sessionId);
			}
		}
	}

	/** 物化时消费挂起意图：并入 factoryOptions，由 SDK 的 model/thinkingLevel 选项应用。 */
	private applyPendingIntents(
		sessionId: string,
		factoryOptions?: RuntimeFactoryOptions,
	): RuntimeFactoryOptions | undefined {
		const modelKey = this.options.pendingIntents.takeModel(sessionId);
		const thinkingLevel = this.options.pendingIntents.takeThinkingLevel(sessionId);
		if (modelKey === undefined && thinkingLevel === undefined) return factoryOptions;
		return {
			...factoryOptions,
			modelKey: modelKey ?? factoryOptions?.modelKey,
			thinkingLevel: (thinkingLevel ?? factoryOptions?.thinkingLevel) as RuntimeFactoryOptions["thinkingLevel"],
		};
	}

	/** 是否有该会话的后台初始化在途（乐观草稿期判定用）。 */
	hasPendingCreation(sessionId: string): boolean {
		return this.creationTargets.has(sessionId);
	}

	async ensureRuntime(sessionId: string): Promise<ManagedRuntime> {
		const disposing = this.disposals.get(sessionId);
		if (disposing) await disposing;
		const existing = this.options.runtimeRegistry.get(sessionId);
		if (existing) return existing;
		// 新建会话的乐观草稿期：runtime 初始化在后台进行、JSONL 未落盘，
		// catalog 查不到。此时发送消息/激活/切模式都必须等待 in-flight
		// 创建 settle（getOrCreate 去重），而不是误判为 "Session not found"。
		if (this.creationTargets.has(sessionId)) {
			let timedOut = false;
			try {
				await withDeadline(
					this.options.runtimeRegistry.awaitInitialization(sessionId),
					SESSION_INIT_TIMEOUT_MS,
					`Session ${sessionId} initialization timed out after ${SESSION_INIT_TIMEOUT_MS / 1000}s`,
				);
			} catch {
				// 初始化卡死：withDeadline 不取消底层 promise，必须主动解挂——
				// 忘掉 in-flight 条目并落到 stored/draft 路径重建，而不是永久等待
				// （此前此处无超时，挂死的初始化会让切模型/发消息永远转圈）。
				timedOut = true;
				this.creationTargets.delete(sessionId);
				this.options.runtimeRegistry.forgetInitialization(sessionId);
			}
			const created = this.options.runtimeRegistry.get(sessionId);
			if (created) return created;
			// 非超时的创建失败保持原语义（明确报错，不隐式重建）；超时解挂后落到
			// stored/draft 路径尝试重建。
			if (!timedOut) throw new Error(`Session ${sessionId} failed to initialize`);
		}
		const stored = this.options.getStoredSession(sessionId);
		if (!stored) {
			// 草稿恢复：草稿索引中的未落盘会话（新建后重启/崩溃恢复）。
			// pi 的 SessionManager 允许用既存 ID 重建 manager（文件尚未写出，
			// 首个 assistant 消息落盘后与新建路径完全同构）。
			const draft = this.options.getDraft(sessionId);
			if (draft) {
				const sessionManager = SessionManager.create(draft.cwd, ensureWorkspaceDir(draft.projectId), {
					id: sessionId,
				});
				const managed = await withDeadline(
					this.createManagedRuntime(draft.cwd, sessionManager, draft.projectId),
					SESSION_INIT_TIMEOUT_MS,
					`Session ${sessionId} initialization timed out after ${SESSION_INIT_TIMEOUT_MS / 1000}s`,
				);
				// 草稿恢复路径没有 initializeCreatedSession 兜底命名：
				// 沿用索引中的名称，与新建路径行为一致。
				managed.runtime.session.setSessionName(draft.name);
				const scope = this.options.scopeRegistry.get(sessionId);
				if (scope) scope.isDefaultName = true;
				return managed;
			}
			// 关闭上面 has() 检查与本次读取之间的完成竞口：创建恰在此间隙
			// settle（registry 已注册但 catalog 尚未刷新）时直接复用。
			const lateBound = this.options.runtimeRegistry.get(sessionId);
			if (lateBound) return lateBound;
			throw new Error(`Session ${sessionId} not found`);
		}
		// 历史会话恢复同样要有 deadline：启动自动激活/点击历史会话都走这里，
		// 无超时的挂死会把激活和所有 ensureRuntime 等待方永久吊住。
		return withDeadline(
			this.createManagedRuntime(
				stored.cwd,
				this.options.openSessionManager(stored),
				stored.projectId,
				stored.created.getTime(),
			),
			SESSION_INIT_TIMEOUT_MS,
			`Session ${sessionId} initialization timed out after ${SESSION_INIT_TIMEOUT_MS / 1000}s`,
		);
	}

	async disposeRuntime(sessionId: string, abort = false): Promise<void> {
		const existing = this.disposals.get(sessionId);
		if (existing) return existing;
		const disposal = this.performDisposeRuntime(sessionId, abort);
		this.disposals.set(sessionId, disposal);
		try {
			await disposal;
		} finally {
			if (this.disposals.get(sessionId) === disposal) this.disposals.delete(sessionId);
		}
	}

	async disposeAllRuntimes(): Promise<void> {
		// 关停不能被挂死的初始化无限吊住（见 DISPOSE_AWAIT_TIMEOUT_MS 注释）：
		// 超时后放弃等待 in-flight 创建，直接处置已注册的 runtime。
		try {
			await withDeadline(
				this.options.runtimeRegistry.awaitAllInitializations(),
				DISPOSE_AWAIT_TIMEOUT_MS,
				`Runtime initializations did not settle within ${DISPOSE_AWAIT_TIMEOUT_MS / 1000}s during shutdown`,
			);
		} catch {
			const pending = this.options.runtimeRegistry.pendingInitializations();
			console.error(`[Look] Shutdown timed out waiting for session initializations: ${pending.join(", ")}`);
		}
		const sessionIds = [...this.options.runtimeRegistry.keys()];
		await Promise.all(sessionIds.map((sessionId) => this.disposeRuntime(sessionId, true)));
	}

	async activateSession(sessionId: string, opts?: { skipSnapshot?: boolean }): Promise<void> {
		const activationEpoch = ++this.activationEpoch;
		const isLatestActivation = (): boolean => activationEpoch === this.activationEpoch;
		if (this.options.selection.isCurrent(sessionId) && this.options.runtimeRegistry.has(sessionId)) {
			if (!isLatestActivation()) return;
			// 渲染端已在顶部打开且持有快照时（skipSnapshot），只确认 selection 已是最新，
			// 不重发全量会话历史。避免渲染端 entries 换新引用 → timeline 重算 → 全部消息重渲染。
			if (opts?.skipSnapshot) {
				this.refreshActiveProjectSessions(sessionId);
			} else {
				this.options.events.emitSessionState(sessionId, "activate");
			}
			return;
		}
		// 记录调用前是否已有 live runtime：仅当 runtime 可复用且渲染端持有快照（skipSnapshot）
		// 时才可跳过快照重发；若 runtime 是新创建的（从磁盘恢复），先发一个有界尾部
		// 预览，让 renderer 在同步 SessionManager.open() 阻塞前已有可见内容。
		const hadRuntime = this.options.runtimeRegistry.has(sessionId);
		const stored = this.options.getStoredSession(sessionId);
		if (!hadRuntime && stored && this.options.emitSessionPreview) {
			try {
				await this.options.emitSessionPreview(sessionId, stored);
				await yieldToRenderer();
			} catch (error) {
				console.warn(`[Look][RuntimeLifecycle] preview failed for ${sessionId}:`, error);
			}
		}
		const managed = await this.ensureRuntime(sessionId);
		// A slower activation may still finish runtime warm-up, but it must not
		// roll selection or renderer state back after a newer click.
		if (!isLatestActivation()) return;
		// 同一项目内切换会话：项目列表与会话列表都没有变化，跳过磁盘扫描和
		// project:list / project:active-changed 事件风暴（快速连点时的卡顿主因）。
		// 仅跨项目切换才需要刷新项目级状态。
		// 注意：以「最近一次已广播的项目」为基准，而非内部 activeProjectId——
		// 新建会话路径（session-lifecycle-service）会直接 setActiveProjectId 但不广播，
		// 若用内部值判定，会把这种「渲染端还不知情」的切换误判为同项目，
		// 导致渲染端项目高亮/文件面板/最后活跃项目持久化永久漂移且不自愈。
		const projectChanged = this.lastBroadcastProjectId !== managed.projectId;
		this.options.selection.setCurrent(sessionId);
		this.options.subAgentRuntimeService.cancelSubSessionCleanup(sessionId);
		if (projectChanged) {
			this.options.setActiveProjectId(managed.projectId);
			await this.options.refreshProjectSessions(managed.projectId);
			if (!isLatestActivation()) return;
			this.options.events.emitProjectList();
			this.options.events.emit({ type: "project:active-changed", projectId: managed.projectId });
			this.lastBroadcastProjectId = managed.projectId;
		}
		if (opts?.skipSnapshot && hadRuntime) {
			// 轻量激活：仅跨项目切换时需要刷新新项目的会话列表；同项目内列表没变，跳过。
			if (projectChanged) {
				this.options.events.emitSessionList(managed.projectId);
			}
		} else {
			this.options.events.emitSessionState(sessionId);
		}
	}

	/** skipSnapshot 命中 current 短路时，仍刷新该会话所在项目的侧边栏列表。 */
	private refreshActiveProjectSessions(sessionId: string): void {
		const info = this.options.getStoredSession(sessionId);
		const projectId = info?.projectId;
		if (!projectId) return;
		this.options.events.emitSessionList(projectId);
	}

	private async bindRuntime(
		runtime: AgentSessionRuntime,
		projectId: string,
		createdAt: number,
	): Promise<ManagedRuntime> {
		const session = runtime.session;
		// Initialization finished after a timed-out dispose: fail here so
		// discardFailedCreation tears the runtime down instead of registering
		// a session the user already deleted.
		if (this.disposedDuringInitialization.delete(session.sessionId)) {
			throw new Error(`Session ${session.sessionId} was disposed while initializing`);
		}
		const existing = this.options.runtimeRegistry.get(session.sessionId);
		if (existing) throw new Error(`Session ${session.sessionId} already has a live runtime`);
		this.restoreSessionState(session);
		await this.bindExtensions(session);
		const managed: ManagedRuntime = {
			runtime,
			session: createPiSessionView(runtime),
			projectId,
			cwd: runtime.cwd,
			createdAt,
			binding: this.bindingFor(session),
			unsubscribe: () => {},
		};
		this.options.scopeRegistry.acquire(session.sessionId, projectId);
		managed.unsubscribe = this.subscribe(session);
		runtime.setBeforeSessionInvalidate(() => {
			this.reportCleanupErrors(managed.binding.sessionId, this.persistBindingState(managed.binding));
		});
		runtime.setRebindSession(async (nextSession) => this.rebindRuntime(managed, nextSession));
		this.options.runtimeRegistry.set(session.sessionId, managed);
		this.options.planService.syncToolState(session.sessionId);
		this.options.sessionSubagentService.applyDefaultOnBind(session.sessionId, session);
		// 初始化窗口内到达的挂起意图：创建时已消费的不会重复（take 语义），
		// 这里补应用创建之后才到达的模型/思考切换。先于 ensureSessionModel——
		// 应用成功则模型已就位，兜底自然跳过。
		try {
			const pendingModelKey = this.options.pendingIntents.takeModel(session.sessionId);
			const pendingModel = pendingModelKey ? this.options.resolveModel(pendingModelKey) : undefined;
			if (pendingModel) await session.setModel(pendingModel);
			const pendingThinking = this.options.pendingIntents.takeThinkingLevel(session.sessionId);
			if (pendingThinking !== undefined) session.setThinkingLevel(pendingThinking);
		} catch {
			// 挂起意图应用失败（如凭据刚好失效）：交给 ensureSessionModel 兜底。
		}
		// 模型兜底:SDK 解析失败(快照失真等)时填充首个可用模型,统一覆盖
		// 新建/历史恢复/子会话三条路径。await 保证后续 agent:created/snapshot
		// 推送时模型已就位(内部已 catch,失败不阻塞绑定;不额外推送,
		// 避免改变激活路径的事件计数语义)。
		try {
			await this.options.ensureSessionModel(session);
		} catch {
			// 兜底失败不阻塞运行时绑定(发送时会报明确错误)
		}
		// runtime 已注册、模型已就位：flush 挂起消息等待就动作（回调内部自管异常）。
		this.options.onSessionBound?.(managed);
		this.emitRuntimeDiagnostics(session.sessionId, runtime);
		return managed;
	}

	private async rebindRuntime(managed: ManagedRuntime, session: AgentSession): Promise<void> {
		const { runtime } = managed;
		const previousBinding = managed.binding;
		const previousSessionId = previousBinding.sessionId;
		if (this.options.runtimeRegistry.get(previousSessionId) !== managed) {
			throw new Error("Runtime replacement lost its registry entry");
		}
		const nextBinding = this.bindingFor(session);
		if (session.sessionId !== previousSessionId) {
			// 有界等待新 id 的 in-flight 初始化（防止挂死吊住 rebind）；超时继续
			// 走碰撞检查，迟到注册的冲突由 bindRuntime 的冲突检测兜底。
			await withDeadline(
				this.options.runtimeRegistry.awaitInitialization(session.sessionId),
				DISPOSE_AWAIT_TIMEOUT_MS,
				`Session ${session.sessionId} initialization did not settle before rebind`,
			).catch(() => undefined);
		}
		const collision = this.options.runtimeRegistry.get(session.sessionId);
		if (session.sessionId !== previousSessionId && collision) {
			await this.discardReboundRuntime(previousBinding, nextBinding, managed, RebindErrorAction.CleanupPrevious);
			throw new Error(`Session ${session.sessionId} already has a live runtime`);
		}
		if (runtime.cwd !== managed.cwd) {
			await this.discardReboundRuntime(previousBinding, nextBinding, managed, RebindErrorAction.CleanupPrevious);
			throw new Error(`Runtime cwd cannot change during session replacement: ${managed.cwd} -> ${runtime.cwd}`);
		}

		managed.unsubscribe();
		managed.unsubscribe = () => {};
		this.reportCleanupErrors(
			previousSessionId,
			this.cleanupSessionState(previousBinding, "Runtime was replaced", true),
		);

		this.options.runtimeRegistry.delete(previousSessionId);
		managed.binding = nextBinding;
		this.options.runtimeRegistry.set(session.sessionId, managed);
		this.options.scopeRegistry.acquire(session.sessionId, managed.projectId);
		this.restoreSessionState(session);
		try {
			await this.bindExtensions(session);
			managed.unsubscribe = this.subscribe(session);
			this.options.planService.syncToolState(session.sessionId);
			this.options.sessionSubagentService.applyDefaultOnBind(session.sessionId, session);
		} catch (error) {
			await this.discardReboundRuntime(previousBinding, nextBinding, managed, RebindErrorAction.CleanupNext);
			throw error;
		}
		this.options.selection.replaceIfCurrent(previousSessionId, session.sessionId);
		if (session.sessionId !== previousSessionId) {
			// previous id was unbound via cleanupSessionState → onSessionDisposed
			this.options.associateRuntimePort?.(session.sessionId);
		}
		this.emitRuntimeDiagnostics(session.sessionId, runtime);
	}

	private assertRuntimeTarget(managed: ManagedRuntime, cwd: string, projectId: string): void {
		if (managed.cwd !== cwd || managed.projectId !== projectId) {
			throw new Error(`Session ${managed.binding.sessionId} is already live for another project or cwd`);
		}
	}

	private async discardFailedCreation(runtime: AgentSessionRuntime): Promise<void> {
		const sessionId = runtime.session.sessionId;
		const managed = this.options.runtimeRegistry.get(sessionId);
		if (managed && managed.runtime !== runtime) {
			await runtime.dispose().catch((error) => {
				console.error("[Look] Failed to dispose colliding runtime after initialization failure:", error);
			});
			return;
		}
		if (managed?.runtime === runtime) {
			managed.unsubscribe();
			this.options.runtimeRegistry.delete(sessionId);
		}
		this.reportCleanupErrors(
			sessionId,
			this.cleanupSessionState(this.bindingFor(runtime.session), "Runtime initialization failed", false),
		);
		await runtime.dispose().catch((error) => {
			console.error("[Look] Failed to dispose runtime after initialization failure:", error);
		});
	}

	private async discardReboundRuntime(
		previousBinding: RuntimeSessionBinding,
		nextBinding: RuntimeSessionBinding,
		managed: ManagedRuntime,
		action: RebindErrorAction,
	): Promise<void> {
		const previousSessionId = previousBinding.sessionId;
		const nextSessionId = nextBinding.sessionId;
		managed.unsubscribe();
		this.options.runtimeRegistry.delete(previousSessionId);
		if (this.options.runtimeRegistry.get(nextSessionId)?.runtime === managed.runtime) {
			this.options.runtimeRegistry.delete(nextSessionId);
		}
		if (action === RebindErrorAction.CleanupPrevious) {
			this.reportCleanupErrors(
				previousSessionId,
				this.cleanupSessionState(previousBinding, "Runtime replacement failed", true),
			);
		}
		if (action === RebindErrorAction.CleanupNext) {
			this.reportCleanupErrors(
				nextSessionId,
				this.cleanupSessionState(nextBinding, "Runtime replacement failed", false),
			);
		}
		// The previous binding is always being torn down — clear it from selection.
		this.options.selection.clearIfCurrent(previousSessionId);
		if (action === RebindErrorAction.CleanupNext) {
			this.options.selection.clearIfCurrent(nextSessionId);
		}
		await managed.runtime.dispose().catch((error) => {
			console.error("[Look] Failed to dispose invalid rebound runtime:", error);
		});
	}

	private cleanupSessionState(binding: RuntimeSessionBinding, reason: string, persist: boolean): unknown[] {
		const { sessionId, sessionManager } = binding;
		const errors: unknown[] = [];
		const attempt = (task: () => void) => {
			try {
				task();
			} catch (error) {
				errors.push(error);
			}
		};
		attempt(() => this.options.permissionService.cancelPending(sessionId));
		attempt(() => this.options.planService.cancelInteractions(sessionId, reason));
		if (persist) {
			attempt(() => this.options.permissionService.persistIfDirty(sessionId, sessionManager));
			attempt(() => this.options.planService.persistToolSnapshotIfDirty(sessionId, sessionManager));
		}
		attempt(() => this.options.autoTitleService.dispose(sessionId));
		const scope = this.options.scopeRegistry.get(sessionId);
		if (scope) scope.isDefaultName = false;
		attempt(() => this.options.subAgentRuntimeService.cancelSubSessionCleanup(sessionId));
		attempt(() => this.options.permissionService.disposeSession(sessionId));
		attempt(() => this.options.planService.disposeSession(sessionId));
		attempt(() => this.options.sessionPermissionOrchestrator.disposeSession(sessionId));
		attempt(() => this.options.pendingIntents.clear(sessionId));
		attempt(() => this.options.onSessionDisposed?.(sessionId));
		if (scope) attempt(() => this.options.eventProcessor.dispose(sessionId));
		attempt(() => this.options.scopeRegistry.release(sessionId));
		attempt(() => this.options.sessionSubagentService.clearSession(sessionId));
		attempt(() => this.options.sessionNotifier.disposeSession(sessionId));
		return errors;
	}

	private reportCleanupErrors(sessionId: string, errors: unknown[]): void {
		for (const error of errors) {
			console.error(`[Look] Failed to clean up session state for ${sessionId}:`, error);
		}
	}

	private async performDisposeRuntime(sessionId: string, abort: boolean): Promise<void> {
		// 等待 in-flight 初始化必须有界：销毁（删除会话/关停）不该为挂死的
		// 初始化永久等待。超时后处置当前已注册状态；若此时仍未注册，则留
		// tombstone，由迟到的 bindRuntime 拆毁（见 disposedDuringInitialization）。
		let initTimedOut = false;
		try {
			await withDeadline(
				this.options.runtimeRegistry.awaitInitialization(sessionId),
				DISPOSE_AWAIT_TIMEOUT_MS,
				`Session ${sessionId} initialization did not settle within ${DISPOSE_AWAIT_TIMEOUT_MS / 1000}s before dispose`,
			);
		} catch {
			initTimedOut = true;
			console.error(`[Look] Timed out waiting for initialization before disposing session ${sessionId}`);
		}
		const managed = this.options.runtimeRegistry.get(sessionId);
		if (!managed) {
			if (initTimedOut) this.disposedDuringInitialization.add(sessionId);
			return;
		}
		const errors: unknown[] = [];
		const attempt = (task: () => void) => {
			try {
				task();
			} catch (error) {
				errors.push(error);
			}
		};
		attempt(() => this.options.permissionService.cancelPending(sessionId));
		attempt(() => this.options.planService.cancelInteractions(sessionId, "Session runtime was disposed"));
		let hasPending = false;
		try {
			hasPending = this.options.subAgentRegistry.hasPending(sessionId);
		} catch (error) {
			errors.push(error);
		}
		if (hasPending) {
			// 父会话销毁 → 自身作为子会话被中止（forceAborted，而不是 forceFailed）：
			// forceFailed 仅用于运行/预检失败，避免“中止”被误报成“失败”。
			attempt(() => this.options.subAgentRuntimeService.finalizeSubSession(sessionId, false, true));
		}
		attempt(() => this.options.subAgentRuntimeService.finalizePendingChildren(sessionId));
		attempt(() => this.options.subAgentRegistry.unregister(sessionId));
		if (abort && managed.runtime.session.isStreaming) {
			try {
				await managed.runtime.session.abort();
			} catch (error) {
				errors.push(error);
			}
		}
		attempt(() => this.options.permissionService.persistIfDirty(sessionId, managed.binding.sessionManager));
		attempt(() => this.options.planService.persistToolSnapshotIfDirty(sessionId, managed.binding.sessionManager));
		attempt(() => this.options.autoTitleService.dispose(sessionId));
		const scope = this.options.scopeRegistry.get(sessionId);
		if (scope) scope.isDefaultName = false;
		attempt(() => this.options.subAgentRuntimeService.cancelSubSessionCleanup(sessionId));
		attempt(() => managed.unsubscribe());
		this.options.runtimeRegistry.delete(sessionId);
		attempt(() => this.options.permissionService.disposeSession(sessionId));
		attempt(() => this.options.planService.disposeSession(sessionId));
		attempt(() => this.options.sessionPermissionOrchestrator.disposeSession(sessionId));
		attempt(() => this.options.pendingIntents.clear(sessionId));
		attempt(() => this.options.onSessionDisposed?.(sessionId));
		if (scope) attempt(() => this.options.eventProcessor.dispose(sessionId));
		attempt(() => this.options.scopeRegistry.release(sessionId));
		attempt(() => this.options.sessionSubagentService.clearSession(sessionId));
		attempt(() => this.options.sessionNotifier.disposeSession(sessionId));
		this.options.runtimeRegistry.releaseExclusive(sessionId);
		// If the disposed session was the currently selected one, clear the
		// selection so the renderer never holds a dangling active-session id.
		this.options.selection.clearIfCurrent(sessionId);
		try {
			await managed.runtime.dispose();
		} catch (error) {
			errors.push(error);
		}
		if (errors.length > 0) {
			throw new AggregateError(errors, `Failed to fully dispose runtime ${sessionId}`);
		}
	}

	private restoreSessionState(session: AgentSession): void {
		this.options.permissionService.restoreFromSession(session.sessionId, session.sessionManager);
		this.options.planService.restoreToolSnapshot(session.sessionId, session.sessionManager);
	}

	private bindingFor(session: AgentSession): RuntimeSessionBinding {
		return { sessionId: session.sessionId, sessionManager: session.sessionManager };
	}

	private persistBindingState(binding: RuntimeSessionBinding): unknown[] {
		const errors: unknown[] = [];
		try {
			this.options.permissionService.persistIfDirty(binding.sessionId, binding.sessionManager);
		} catch (error) {
			errors.push(error);
		}
		try {
			this.options.planService.persistToolSnapshotIfDirty(binding.sessionId, binding.sessionManager);
		} catch (error) {
			errors.push(error);
		}
		return errors;
	}

	/**
	 * Bind all registered extensions to the session.
	 *
	 * Each extension receives an `ExtensionAPI` object that includes:
	 * - `on()` — subscribe to session lifecycle events
	 * - `registerTool()` — register tools the LLM can call
	 * - `registerProvider(provider)` / `registerProvider(name, config)` — register
	 *   custom model providers with full native support (streamSimple, oauth,
	 *   refreshModels). See pi docs/custom-provider.md for details.
	 */
	private bindExtensions(session: AgentSession): Promise<void> {
		return session.bindExtensions({
			mode: "rpc",
			onError: (error) =>
				this.options.events.emit({
					type: "error",
					agentId: session.sessionId,
					message: String(error),
				}),
		});
	}

	private subscribe(session: AgentSession): () => void {
		return session.subscribe(async (event) => {
			try {
				// await 让 agent_end 分支能在快照发出前完成 duration 持久化。
				await this.options.handleSessionEvent(session.sessionId, event);
			} catch (error) {
				console.error("[Look] Error in session event handler:", error);
			}
		});
	}

	private emitRuntimeDiagnostics(sessionId: string, runtime: AgentSessionRuntime): void {
		for (const diagnostic of runtime.diagnostics) {
			if (diagnostic.type === "error" || diagnostic.type === "warning") {
				this.options.events.emit({ type: "error", agentId: sessionId, message: diagnostic.message });
			}
		}
		if (runtime.modelFallbackMessage) {
			this.options.events.emit({ type: "error", agentId: sessionId, message: runtime.modelFallbackMessage });
		}
	}
}
