import type {
	AgentSession,
	AgentSessionEvent,
	AgentSessionRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { DISPOSE_AWAIT_TIMEOUT_MS } from "../src/main/session/constants.js";
import {
	RuntimeLifecycleCoordinator,
	type RuntimeLifecycleCoordinatorOptions,
} from "../src/main/session/runtime/runtime-lifecycle-coordinator.js";
import { RuntimeRegistry } from "../src/main/session/runtime/runtime-registry.js";
import { ActiveSessionSelection } from "../src/main/session/scope/active-session-selection.js";
import { SessionScopeRegistry } from "../src/main/session/scope/scope-registry.js";
import { SessionPendingIntents } from "../src/main/session/scope/session-pending-intents.js";
import type { StoredSession } from "../src/main/session/services/session-catalog.js";

interface SessionFixture {
	session: AgentSession;
	bindExtensions: ReturnType<typeof vi.fn>;
	abort: ReturnType<typeof vi.fn>;
	setSessionName: ReturnType<typeof vi.fn>;
	unsubscribe: ReturnType<typeof vi.fn>;
	emit(event: AgentSessionEvent): void;
}

interface RuntimeFixture {
	runtime: AgentSessionRuntime;
	dispose: ReturnType<typeof vi.fn>;
	rebind(next: SessionFixture): Promise<void>;
}

function makeSession(sessionId: string, isStreaming = false): SessionFixture {
	let subscriber: ((event: AgentSessionEvent) => void) | undefined;
	const unsubscribe = vi.fn();
	const bindExtensions = vi.fn().mockResolvedValue(undefined);
	const abort = vi.fn().mockResolvedValue(undefined);
	const setSessionName = vi.fn();
	const session = {
		sessionId,
		sessionManager: { getSessionId: () => sessionId } as SessionManager,
		isStreaming,
		bindExtensions,
		abort,
		setSessionName,
		subscribe: vi.fn((callback: (event: AgentSessionEvent) => void) => {
			subscriber = callback;
			return unsubscribe;
		}),
	} as unknown as AgentSession;
	return {
		session,
		bindExtensions,
		abort,
		setSessionName,
		unsubscribe,
		emit: (event) => subscriber?.(event),
	};
}

function makeRuntime(
	initialSession: SessionFixture,
	diagnostics: AgentSessionRuntime["diagnostics"] = [],
): RuntimeFixture {
	let rebindHandler: ((session: AgentSession) => Promise<void>) | undefined;
	let beforeSessionInvalidate: (() => void) | undefined;
	const dispose = vi.fn(async () => {
		beforeSessionInvalidate?.();
	});
	const runtime = {
		session: initialSession.session,
		cwd: "/project",
		diagnostics,
		modelFallbackMessage: undefined,
		dispose,
		setBeforeSessionInvalidate: vi.fn((handler: () => void) => {
			beforeSessionInvalidate = handler;
		}),
		setRebindSession: vi.fn((handler: (session: AgentSession) => Promise<void>) => {
			rebindHandler = handler;
		}),
	} as unknown as AgentSessionRuntime;
	return {
		runtime,
		dispose,
		rebind: async (next) => {
			beforeSessionInvalidate?.();
			(runtime as { session: AgentSession }).session = next.session;
			if (!rebindHandler) throw new Error("rebind handler was not installed");
			await rebindHandler(next.session);
		},
	};
}

function storedSession(id: string): StoredSession {
	return {
		id,
		name: "Session",
		firstMessage: "",
		messageCount: 1,
		created: new Date(123),
		modified: new Date(123),
		path: `/sessions/${id}.jsonl`,
		cwd: "/project",
		projectId: "project-1",
		allMessagesText: "",
	};
}

function makeCoordinator(
	runtimeFixture: RuntimeFixture,
	stored = storedSession("session-1"),
	initialActiveProjectId: string | null = null,
) {
	const runtimeRegistry = new RuntimeRegistry();
	const scopeRegistry = new SessionScopeRegistry();
	const selection = new ActiveSessionSelection();
	const emitted: unknown[] = [];
	const dependencies = {
		runtimeFactory: { create: vi.fn().mockResolvedValue(runtimeFixture.runtime) },
		runtimeRegistry,
		scopeRegistry,
		permissionService: {
			restoreFromSession: vi.fn(),
			cancelPending: vi.fn(),
			persistIfDirty: vi.fn(),
			disposeSession: vi.fn(),
		},
		planService: {
			restoreToolSnapshot: vi.fn(),
			syncToolState: vi.fn(),
			cancelInteractions: vi.fn(),
			persistToolSnapshotIfDirty: vi.fn(),
			disposeSession: vi.fn(),
		},
		sessionPermissionOrchestrator: { disposeSession: vi.fn() },
		subAgentRegistry: {
			hasPending: vi.fn().mockReturnValue(false),
			unregister: vi.fn(),
		},
		subAgentRuntimeService: {
			finalizeSubSession: vi.fn(),
			finalizePendingChildren: vi.fn(),
			cancelSubSessionCleanup: vi.fn(),
		},
		autoTitleService: { dispose: vi.fn() },
		eventProcessor: { dispose: vi.fn() },
		sessionSubagentService: { applyDefaultOnBind: vi.fn(), clearSession: vi.fn() },
		sessionNotifier: { disposeSession: vi.fn() },
		selection,
		ensureSessionModel: vi.fn().mockResolvedValue(undefined),
		pendingIntents: new SessionPendingIntents(),
		resolveModel: vi.fn(() => undefined),
		getStoredSession: vi.fn((sessionId: string) => (sessionId === stored.id ? stored : undefined)),
		getDraft: vi.fn(() => undefined),
		emitSessionPreview: vi.fn().mockResolvedValue(undefined),
		openSessionManager: vi.fn(() => ({ getSessionId: () => stored.id }) as SessionManager),
		handleSessionEvent: vi.fn(),
		setActiveProjectId: vi.fn(),
		getActiveProjectId: vi.fn(() => initialActiveProjectId),
		refreshProjectSessions: vi.fn().mockResolvedValue([]),
		events: {
			emit: vi.fn((event) => emitted.push(event)),
			emitSessionState: vi.fn(),
			emitSessionList: vi.fn(),
			emitProjectList: vi.fn(),
		},
	} satisfies RuntimeLifecycleCoordinatorOptions;
	return {
		coordinator: new RuntimeLifecycleCoordinator(dependencies),
		dependencies,
		runtimeRegistry,
		scopeRegistry,
		selection,
		emitted,
	};
}

describe("RuntimeLifecycleCoordinator", () => {
	it("emits a bounded preview before synchronously opening a cold session", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		const order: string[] = [];
		vi.mocked(fixture.dependencies.emitSessionPreview).mockImplementation(async () => {
			order.push("preview");
		});
		vi.mocked(fixture.dependencies.openSessionManager).mockImplementation(() => {
			order.push("open");
			return session.session.sessionManager;
		});

		await fixture.coordinator.activateSession("session-1");

		expect(order).toEqual(["preview", "open"]);
	});

	it("deduplicates ensureRuntime and binds all session-local state once", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await gate;
			return runtime.runtime;
		});

		const first = fixture.coordinator.ensureRuntime("session-1");
		const second = fixture.coordinator.ensureRuntime("session-1");
		release();

		expect(await first).toBe(await second);
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalledTimes(1);
		expect(session.bindExtensions).toHaveBeenCalledWith(expect.objectContaining({ mode: "rpc" }));
		expect(fixture.dependencies.permissionService.restoreFromSession).toHaveBeenCalledWith(
			"session-1",
			session.session.sessionManager,
		);
		expect(fixture.dependencies.planService.restoreToolSnapshot).toHaveBeenCalledWith(
			"session-1",
			session.session.sessionManager,
		);
		expect(fixture.scopeRegistry.has("session-1")).toBe(true);
		expect(fixture.runtimeRegistry.get("session-1")?.projectId).toBe("project-1");

		const event = { type: "agent_start" } as AgentSessionEvent;
		session.emit(event);
		expect(fixture.dependencies.handleSessionEvent).toHaveBeenCalledWith("session-1", event);
	});

	it("deduplicates concurrent calls at the shared runtime creation boundary", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await gate;
			return runtime.runtime;
		});

		const first = fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");
		const second = fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");
		release();

		expect(await first).toBe(await second);
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalledTimes(1);
		expect(session.bindExtensions).toHaveBeenCalledTimes(1);
	});

	it("ensureRuntime 等待乐观草稿期的 in-flight 创建，而不是报 Session not found", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		// 草稿期：catalog 无 stored（JSONL 未落盘）
		vi.mocked(fixture.dependencies.getStoredSession).mockReturnValue(undefined);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await gate;
			return runtime.runtime;
		});

		const creation = fixture.coordinator.createManagedRuntime(
			"/project",
			session.session.sessionManager,
			"project-1",
		);
		const ensured = fixture.coordinator.ensureRuntime("session-1");
		release();

		expect(await ensured).toBe(await creation);
	});

	it("ensureRuntime 恢复草稿索引中的未落盘会话（重启恢复路径）", async () => {
		const session = makeSession("draft-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime, storedSession("session-1"));
		vi.mocked(fixture.dependencies.getStoredSession).mockReturnValue(undefined);
		vi.mocked(fixture.dependencies.getDraft).mockReturnValue({
			cwd: "/project",
			projectId: "project-1",
			name: "重启草稿",
		});

		const managed = await fixture.coordinator.ensureRuntime("draft-1");

		// 用草稿 ID 重建 SessionManager（文件未落盘），并沿用索引中的名称。
		expect(managed.runtime.session.sessionId).toBe("draft-1");
		expect(session.setSessionName).toHaveBeenCalledWith("重启草稿");
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalled();
	});

	it("bind 时补应用初始化窗口内到达的挂起模型/思考意图", async () => {
		const session = makeSession("session-1");
		const setModel = vi.fn().mockResolvedValue(undefined);
		const setThinkingLevel = vi.fn();
		(session.session as unknown as Record<string, unknown>).setModel = setModel;
		(session.session as unknown as Record<string, unknown>).setThinkingLevel = setThinkingLevel;
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		const pendingModel = { provider: "openai", id: "gpt-test" };
		vi.mocked(fixture.dependencies.resolveModel).mockReturnValue(pendingModel as never);

		// 创建已开始后（意图未能在创建时消费）才记录挂起意图。
		const creation = fixture.coordinator.createManagedRuntime(
			"/project",
			session.session.sessionManager,
			"project-1",
		);
		fixture.dependencies.pendingIntents.setModel("session-1", "openai/gpt-test");
		fixture.dependencies.pendingIntents.setThinkingLevel("session-1", "high");
		await creation;

		expect(setModel).toHaveBeenCalledWith(pendingModel);
		expect(setThinkingLevel).toHaveBeenCalledWith("high");
	});

	it("创建时已存在的挂起意图经 factoryOptions 透传且 bind 时不重复应用", async () => {
		const session = makeSession("session-1");
		const setModel = vi.fn().mockResolvedValue(undefined);
		(session.session as unknown as Record<string, unknown>).setModel = setModel;
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		fixture.dependencies.pendingIntents.setModel("session-1", "openai/gpt-test");

		await fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");

		// 创建时经 applyPendingIntents 消费（take 语义）→ bind 时不再重复 setModel。
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalledWith(
			"/project",
			session.session.sessionManager,
			undefined,
			expect.objectContaining({ modelKey: "openai/gpt-test" }),
		);
		expect(setModel).not.toHaveBeenCalled();
	});

	it("ensureRuntime 在草稿期创建失败时抛出初始化失败错误", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		vi.mocked(fixture.dependencies.getStoredSession).mockReturnValue(undefined);
		let rejectCreation!: (error: Error) => void;
		const gate = new Promise<never>((_resolve, reject) => {
			rejectCreation = reject;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await gate;
			return runtime.runtime;
		});

		const creation = fixture.coordinator.createManagedRuntime(
			"/project",
			session.session.sessionManager,
			"project-1",
		);
		const ensured = fixture.coordinator.ensureRuntime("session-1");
		rejectCreation(new Error("bind boom"));

		await expect(creation).rejects.toThrow("bind boom");
		// 创建在途失败：ensureRuntime 等到 settle 后给出明确的初始化失败错误
		await expect(ensured).rejects.toThrow("Session session-1 failed to initialize");
	});

	it("disposes a runtime when extension binding fails", async () => {
		const session = makeSession("session-1");
		session.bindExtensions.mockRejectedValueOnce(new Error("extension bind failed"));
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);

		await expect(
			fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1"),
		).rejects.toThrow("extension bind failed");
		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.dependencies.permissionService.disposeSession).toHaveBeenCalledWith("session-1");
		expect(fixture.dependencies.planService.disposeSession).toHaveBeenCalledWith("session-1");
	});

	it("moves registry, scope, persisted state, and active selection during rebind", async () => {
		const firstSession = makeSession("session-1");
		const nextSession = makeSession("session-2");
		const runtime = makeRuntime(firstSession);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");
		fixture.selection.setCurrent("session-1");

		await runtime.rebind(nextSession);

		expect(firstSession.unsubscribe).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.runtimeRegistry.get("session-2")?.runtime).toBe(runtime.runtime);
		expect(fixture.scopeRegistry.has("session-1")).toBe(false);
		expect(fixture.scopeRegistry.has("session-2")).toBe(true);
		expect(nextSession.bindExtensions).toHaveBeenCalledTimes(1);
		expect(fixture.dependencies.permissionService.cancelPending).toHaveBeenCalledWith("session-1");
		expect(fixture.dependencies.permissionService.persistIfDirty).toHaveBeenCalledWith(
			"session-1",
			firstSession.session.sessionManager,
		);
		expect(fixture.dependencies.permissionService.persistIfDirty).not.toHaveBeenCalledWith(
			"session-1",
			nextSession.session.sessionManager,
		);
		expect(fixture.dependencies.planService.persistToolSnapshotIfDirty).toHaveBeenCalledWith(
			"session-1",
			firstSession.session.sessionManager,
		);
		expect(fixture.dependencies.permissionService.restoreFromSession).toHaveBeenLastCalledWith(
			"session-2",
			nextSession.session.sessionManager,
		);
		expect(fixture.dependencies.planService.syncToolState).toHaveBeenLastCalledWith("session-2");
		expect(fixture.selection.currentId).toBe("session-2");
	});

	it("rejects a rebind that would replace another live runtime", async () => {
		const firstSession = makeSession("session-1");
		const secondSession = makeSession("session-2");
		const firstRuntime = makeRuntime(firstSession);
		const secondRuntime = makeRuntime(secondSession);
		const fixture = makeCoordinator(firstRuntime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockResolvedValueOnce(secondRuntime.runtime);
		await fixture.coordinator.createManagedRuntime("/project", secondSession.session.sessionManager, "project-1");

		await expect(firstRuntime.rebind(secondSession)).rejects.toThrow("already has a live runtime");
		expect(firstRuntime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.runtimeRegistry.get("session-2")?.runtime).toBe(secondRuntime.runtime);
		expect(firstSession.unsubscribe).toHaveBeenCalledTimes(1);
		expect(fixture.dependencies.permissionService.disposeSession).not.toHaveBeenCalledWith("session-2");
	});

	it("discards a rebound runtime when extension binding fails", async () => {
		const firstSession = makeSession("session-1");
		const nextSession = makeSession("session-2");
		nextSession.bindExtensions.mockRejectedValueOnce(new Error("extension bind failed"));
		const runtime = makeRuntime(firstSession);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");
		fixture.selection.setCurrent("session-1");

		await expect(runtime.rebind(nextSession)).rejects.toThrow("extension bind failed");

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.runtimeRegistry.has("session-2")).toBe(false);
		expect(fixture.scopeRegistry.has("session-1")).toBe(false);
		expect(fixture.scopeRegistry.has("session-2")).toBe(false);
		expect(fixture.selection.currentId).toBeNull();
	});

	it("discards a rebound runtime when session-local finalization fails", async () => {
		const firstSession = makeSession("session-1");
		const nextSession = makeSession("session-2");
		const runtime = makeRuntime(firstSession);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");
		vi.mocked(fixture.dependencies.planService.syncToolState).mockImplementationOnce(() => {
			throw new Error("tool sync failed");
		});

		await expect(runtime.rebind(nextSession)).rejects.toThrow("tool sync failed");

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.runtimeRegistry.has("session-2")).toBe(false);
	});

	it("rejects and disposes a replacement that changes the runtime cwd", async () => {
		const firstSession = makeSession("session-1");
		const nextSession = makeSession("session-2");
		const runtime = makeRuntime(firstSession);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");
		fixture.selection.setCurrent("session-1");
		(runtime.runtime as { cwd: string }).cwd = "/other-project";

		await expect(runtime.rebind(nextSession)).rejects.toThrow("Runtime cwd cannot change");

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.runtimeRegistry.has("session-2")).toBe(false);
		expect(fixture.selection.currentId).toBeNull();
	});

	it("deduplicates disposal and tears down every session-bound service", async () => {
		const session = makeSession("session-1", true);
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");
		vi.mocked(fixture.dependencies.subAgentRegistry.hasPending).mockReturnValue(true);

		await Promise.all([
			fixture.coordinator.disposeRuntime("session-1", true),
			fixture.coordinator.disposeRuntime("session-1", true),
		]);

		expect(session.abort).toHaveBeenCalledTimes(1);
		expect(session.unsubscribe).toHaveBeenCalledTimes(1);
		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.dependencies.subAgentRuntimeService.finalizeSubSession).toHaveBeenCalledWith(
			"session-1",
			false,
			true,
		);
		expect(fixture.dependencies.permissionService.persistIfDirty).toHaveBeenCalledWith(
			"session-1",
			session.session.sessionManager,
		);
		expect(fixture.dependencies.planService.persistToolSnapshotIfDirty).toHaveBeenCalledWith(
			"session-1",
			session.session.sessionManager,
		);
		expect(fixture.dependencies.eventProcessor.dispose).toHaveBeenCalledWith("session-1");
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.scopeRegistry.has("session-1")).toBe(false);
	});

	it("waits for disposal before recreating the same session runtime", async () => {
		const firstSession = makeSession("session-1");
		const firstRuntime = makeRuntime(firstSession);
		const fixture = makeCoordinator(firstRuntime);
		await fixture.coordinator.createManagedRuntime("/project", firstSession.session.sessionManager, "project-1");

		let releaseDispose!: () => void;
		const disposeGate = new Promise<void>((resolve) => {
			releaseDispose = resolve;
		});
		firstRuntime.dispose.mockImplementationOnce(() => disposeGate);
		const secondSession = makeSession("session-1");
		const secondRuntime = makeRuntime(secondSession);
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockResolvedValueOnce(secondRuntime.runtime);

		const disposal = fixture.coordinator.disposeRuntime("session-1");
		await Promise.resolve();
		const recreated = fixture.coordinator.ensureRuntime("session-1");
		await Promise.resolve();
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalledTimes(1);

		releaseDispose();
		await disposal;
		expect((await recreated).runtime).toBe(secondRuntime.runtime);
		expect(fixture.dependencies.runtimeFactory.create).toHaveBeenCalledTimes(2);
	});

	it("waits for in-flight initialization before disposing all runtimes", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		let releaseCreate!: () => void;
		const createGate = new Promise<void>((resolve) => {
			releaseCreate = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await createGate;
			return runtime.runtime;
		});

		const creation = fixture.coordinator.createManagedRuntime(
			"/project",
			session.session.sessionManager,
			"project-1",
		);
		const disposal = fixture.coordinator.disposeAllRuntimes();
		releaseCreate();
		await Promise.all([creation, disposal]);

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
	});

	it("gives up on a hung initialization during shutdown and still disposes registered runtimes", async () => {
		const hungSession = makeSession("session-hung");
		const liveSession = makeSession("session-live");
		const liveRuntime = makeRuntime(liveSession);
		const fixture = makeCoordinator(liveRuntime);
		// 挂死的初始化：永不 settle（模拟 pi modelRuntime.refresh 挂起的真实事故类别）。
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(
			async (_cwd: string, manager: SessionManager) => {
				if (manager === hungSession.session.sessionManager) await new Promise<void>(() => {});
				return liveRuntime.runtime;
			},
		);

		await fixture.coordinator.createManagedRuntime("/project", liveSession.session.sessionManager, "project-1");
		const hungCreation = fixture.coordinator.createManagedRuntime(
			"/project",
			hungSession.session.sessionManager,
			"project-1",
		);

		vi.useFakeTimers();
		try {
			const disposal = fixture.coordinator.disposeAllRuntimes();
			await vi.advanceTimersByTimeAsync(DISPOSE_AWAIT_TIMEOUT_MS + 100);
			await disposal;

			// 已注册的 runtime 正常处置；挂死的初始化不再阻塞关停。
			expect(liveRuntime.dispose).toHaveBeenCalledTimes(1);
			expect(fixture.runtimeRegistry.has("session-live")).toBe(false);
			expect(fixture.runtimeRegistry.has("session-hung")).toBe(false);
		} finally {
			vi.useRealTimers();
			// 挂死 promise 永不 settle，吞掉 unhandled rejection 噪音（如有）。
			hungCreation.catch(() => undefined);
		}
	});

	it("disposes a runtime that finishes initializing after a timed-out dispose", async () => {
		const session = makeSession("session-late");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		let releaseCreate!: () => void;
		const createGate = new Promise<void>((resolve) => {
			releaseCreate = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async () => {
			await createGate;
			return runtime.runtime;
		});

		const creation = fixture.coordinator.createManagedRuntime(
			"/project",
			session.session.sessionManager,
			"project-1",
		);
		vi.useFakeTimers();
		try {
			const disposal = fixture.coordinator.disposeRuntime("session-late");
			await vi.advanceTimersByTimeAsync(DISPOSE_AWAIT_TIMEOUT_MS + 100);
			await disposal;

			// Dispose gave up waiting; init finishes now and must not register the deleted session.
			releaseCreate();
			await expect(creation).rejects.toThrow(/disposed while initializing/);
		} finally {
			vi.useRealTimers();
		}

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-late")).toBe(false);
	});

	it("finishes teardown when abort fails and reports the disposal error", async () => {
		const session = makeSession("session-1", true);
		session.abort.mockRejectedValueOnce(new Error("abort failed"));
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");

		await expect(fixture.coordinator.disposeRuntime("session-1", true)).rejects.toThrow(
			"Failed to fully dispose runtime session-1",
		);

		expect(runtime.dispose).toHaveBeenCalledTimes(1);
		expect(session.unsubscribe).toHaveBeenCalledTimes(1);
		expect(fixture.runtimeRegistry.has("session-1")).toBe(false);
		expect(fixture.scopeRegistry.has("session-1")).toBe(false);
	});

	it("activates a runtime once and emits a lightweight snapshot when reselected", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime);
		await fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");

		await fixture.coordinator.activateSession("session-1");
		await fixture.coordinator.activateSession("session-1");

		expect(fixture.selection.currentId).toBe("session-1");
		expect(fixture.dependencies.setActiveProjectId).toHaveBeenCalledWith("project-1");
		expect(fixture.dependencies.refreshProjectSessions).toHaveBeenCalledTimes(1);
		expect(fixture.dependencies.events.emitProjectList).toHaveBeenCalledTimes(1);
		expect(fixture.emitted).toContainEqual({ type: "project:active-changed", projectId: "project-1" });
		expect(fixture.dependencies.events.emitSessionState).toHaveBeenLastCalledWith("session-1", "activate");
	});

	it("skips project-level refresh when switching within the same active project", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const fixture = makeCoordinator(runtime, storedSession("session-1"), "project-1");
		await fixture.coordinator.createManagedRuntime("/project", session.session.sessionManager, "project-1");

		await fixture.coordinator.activateSession("session-1");

		expect(fixture.selection.currentId).toBe("session-1");
		expect(fixture.dependencies.setActiveProjectId).not.toHaveBeenCalled();
		expect(fixture.dependencies.refreshProjectSessions).not.toHaveBeenCalled();
		expect(fixture.dependencies.events.emitProjectList).not.toHaveBeenCalled();
		expect(fixture.dependencies.events.emitSessionList).not.toHaveBeenCalled();
		expect(fixture.dependencies.events.emitSessionState).toHaveBeenCalledTimes(1);
	});

	it("lets the newest activation win when an older runtime opens slowly", async () => {
		const sessionA = makeSession("session-a");
		const sessionB = makeSession("session-b");
		const runtimeA = makeRuntime(sessionA);
		const runtimeB = makeRuntime(sessionB);
		const storedA = storedSession("session-a");
		const storedB = storedSession("session-b");
		const fixture = makeCoordinator(runtimeA, storedA, "project-1");
		vi.mocked(fixture.dependencies.getStoredSession).mockImplementation((id) =>
			id === storedA.id ? storedA : id === storedB.id ? storedB : undefined,
		);
		vi.mocked(fixture.dependencies.openSessionManager).mockImplementation((stored) =>
			stored.id === storedA.id ? sessionA.session.sessionManager : sessionB.session.sessionManager,
		);
		let releaseA!: () => void;
		const gateA = new Promise<void>((resolve) => {
			releaseA = resolve;
		});
		vi.mocked(fixture.dependencies.runtimeFactory.create).mockImplementation(async (_cwd, manager) => {
			if (manager.getSessionId() === storedA.id) await gateA;
			return manager.getSessionId() === storedA.id ? runtimeA.runtime : runtimeB.runtime;
		});

		const activationA = fixture.coordinator.activateSession(storedA.id);
		await Promise.resolve();
		const activationB = fixture.coordinator.activateSession(storedB.id);
		await activationB;
		releaseA();
		await activationA;

		expect(fixture.selection.currentId).toBe(storedB.id);
		expect(fixture.dependencies.events.emitSessionState).toHaveBeenCalledTimes(1);
		expect(fixture.dependencies.events.emitSessionState).toHaveBeenCalledWith(storedB.id);
	});

	it("re-broadcasts project:active-changed when internal active project changed silently (createAgent path)", async () => {
		// 场景：新建会话到非激活项目 B 时，session-lifecycle-service 会静默
		// setActiveProjectId(B) 但不广播；随后点击 B 的项目会话必须补发
		// project:active-changed，否则渲染端项目高亮/文件面板会永久漂移。
		const sessionB = makeSession("session-b");
		const runtimeB = makeRuntime(sessionB);
		const fixture = makeCoordinator(runtimeB, storedSession("session-b"), "project-A");
		// 模拟 createAgent 静默改内部 activeProjectId（不广播）
		fixture.dependencies.getActiveProjectId = vi.fn(() => "project-B");
		await fixture.coordinator.createManagedRuntime("/project-b", sessionB.session.sessionManager, "project-B");

		await fixture.coordinator.activateSession("session-b");

		expect(fixture.selection.currentId).toBe("session-b");
		expect(fixture.dependencies.setActiveProjectId).toHaveBeenCalledWith("project-B");
		expect(fixture.dependencies.events.emitProjectList).toHaveBeenCalledTimes(1);
		expect(fixture.emitted).toContainEqual({ type: "project:active-changed", projectId: "project-B" });
	});
});

describe("RuntimeLifecycleCoordinator 模型兜底（ensureSessionModel）", () => {
	it("bindRuntime 时调用 ensureSessionModel 并推送 UI 刷新", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const { coordinator, dependencies } = makeCoordinator(runtime);
		const ensure = vi.mocked(dependencies.ensureSessionModel).mockResolvedValue(undefined);

		await coordinator.ensureRuntime("session-1");

		expect(ensure).toHaveBeenCalledWith(session.session);
	});

	it("ensureSessionModel 抛错时不阻塞运行时绑定", async () => {
		const session = makeSession("session-1");
		const runtime = makeRuntime(session);
		const { coordinator, dependencies, runtimeRegistry } = makeCoordinator(runtime);
		vi.mocked(dependencies.ensureSessionModel).mockRejectedValue(new Error("boom"));

		await expect(coordinator.ensureRuntime("session-1")).resolves.toBeDefined();
		expect(runtimeRegistry.get("session-1")).toBeDefined();
	});
});
