import type { ClineMessage, TurnPhase } from "@shared/ExtensionMessage"
import type { Mode } from "@shared/storage/types"
import type { ClineAskResponse } from "@shared/WebviewMessage"
import type { StateManager } from "@/core/storage/StateManager"
import { Logger } from "@/shared/services/Logger"
import type { SdkInteractionCoordinator } from "./sdk-interaction-coordinator"
import type { SdkMessageCoordinator } from "./sdk-message-coordinator"
import type { SdkSessionConfigBuilder } from "./sdk-session-config-builder"
import type { SdkSessionLifecycle } from "./sdk-session-lifecycle"
import type { SdkTaskHistory } from "./sdk-task-history"
import { prepareTaskResumeStartInput } from "./sdk-task-resume"
import type { SdkSessionHost } from "./session-host"
import type { TaskProxy } from "./task-proxy"
import type { VscodeSessionHost } from "./vscode-session-host"

type StartInput = Parameters<VscodeSessionHost["start"]>[0]
type SessionConfig = Awaited<ReturnType<SdkSessionConfigBuilder["build"]>>

/**
 * Sent when the user resumes a task without typing anything: a turn cannot
 * start without a prompt, so the Resume button needs a synthetic one. Never
 * include the original task text here — the model treats it as new
 * instructions and redoes already-completed work (#12975). Hidden from the
 * transcript by isSyntheticUserPrompt via the [TASK RESUMPTION] prefix.
 */
const TASK_RESUMPTION_PROMPT = "[TASK RESUMPTION] Please continue where you left off."

export interface SdkFollowupCoordinatorOptions {
	stateManager: StateManager
	interactions: SdkInteractionCoordinator
	sessions: SdkSessionLifecycle
	messages: SdkMessageCoordinator
	taskHistory: SdkTaskHistory
	sessionConfigBuilder: SdkSessionConfigBuilder
	getTask: () => TaskProxy | undefined
	createTempSessionHost: () => Promise<SdkSessionHost>
	getWorkspaceRoot: () => Promise<string>
	loadInitialMessages: (sessionHost: SdkSessionHost, taskId: string) => Promise<unknown[] | undefined>
	buildStartSessionInput: (config: SessionConfig, input: { cwd: string; mode: Mode }) => StartInput
	resolveContextMentions: (text: string) => Promise<string>
	resetMessageTranslator: () => void
	postStateToWebview: () => Promise<void>
	/** Resolves once no session rebuild is in flight. */
	waitForPendingRebuilds: () => Promise<void>
	/** Serializes transcript preparation and session start with rebuilds and displayed-task compaction. */
	runExclusive: (operation: () => Promise<void>) => Promise<void>
	/**
	 * Called when resuming a task fails. askResponse moved the turn phase to
	 * streaming before delegating here, so the failure must move it to a
	 * terminal phase or the footer stays stuck on Thinking/Cancel.
	 */
	onResumeFailed: () => void
	/**
	 * Called when a follow-up ends without starting a turn (the displayed task
	 * changed, or no session could be chosen). Settles the streaming phase that
	 * askResponse pre-set, for the same reason as onResumeFailed.
	 */
	onFollowUpAbandoned: () => void
}

/** Per-message choices for a follow-up. */
export interface FollowUpOptions {
	/**
	 * Ask the message as an off-the-record side question (docs/side-questions.md).
	 * Applies only when the message starts a turn of its own: it is ignored when the
	 * message answers a pending approval or question, or joins a running turn.
	 */
	offTheRecord?: boolean
}

export class SdkFollowupCoordinator {
	constructor(private readonly options: SdkFollowupCoordinatorOptions) {}

	async askResponse(
		prompt?: string,
		images?: string[],
		files?: string[],
		askResponse?: ClineAskResponse,
		turnPhaseAtSubmit?: TurnPhase,
		delivery?: "queue" | "steer",
		options?: FollowUpOptions,
	): Promise<void> {
		// A side question needs text to ask; a bare resume is never one.
		const cancellationVersion = this.options.sessions.getCancellationVersion()
		const wasCancelled = () => this.options.sessions.getCancellationVersion() !== cancellationVersion
		const offTheRecord = options?.offTheRecord === true && !!prompt?.trim()
		if (this.options.interactions.resolvePendingToolApproval(prompt, askResponse, images, files)) {
			return
		}

		if (this.options.interactions.resolvePendingAskQuestion(prompt)) {
			return
		}

		const activeSession = this.options.sessions.getActiveSession()
		const task = this.options.getTask()
		const submittedDuringActiveTurn = turnPhaseAtSubmit === "streaming" || turnPhaseAtSubmit === "awaiting_approval"
		if (activeSession && (activeSession.isRunning || submittedDuringActiveTurn)) {
			await this.queueToActiveSession(activeSession, prompt, images, files, delivery)
			return
		}

		// Rebuilds replace idle sessions. Wait before acquiring the shared
		// prepare/start boundary so this follow-up cannot target a replaced host.
		await this.options.waitForPendingRebuilds()
		if (wasCancelled()) return

		await this.options.runExclusive(async () => {
			if (wasCancelled()) return
			// Task navigation does not use the rebuild scheduler. Do not deliver a
			// prompt submitted from one task into a task selected while we waited.
			// Compare by taskId: reloading the same task allocates a new TaskProxy,
			// and the user's follow-up should survive that.
			if (task && this.options.getTask()?.taskId !== task.taskId) {
				await this.abandonFollowUp(
					`askResponse: Task changed while waiting to resume ${task.taskId}; cancelling follow-up`,
				)
				return
			}

			const currentSession = this.options.sessions.getActiveSession()
			if (currentSession && (currentSession.isRunning || submittedDuringActiveTurn)) {
				await this.queueToActiveSession(currentSession, prompt, images, files, delivery)
				return
			}

			// Stopping a turn keeps the session alive, so a matching idle
			// session is continued in place — mirroring the CLI, which reuses
			// the live session after an abort. Rebuilding from task history is
			// needed after a failure or without a live session (opened from
			// history, extension host reload).
			// A thrown send can tear down the engine session while the extension
			// still holds its proxy. Retry must rebuild it from history rather
			// than repeatedly sending to that dead session.
			if (currentSession && turnPhaseAtSubmit !== "error" && (!task || currentSession.sessionId === task.taskId)) {
				await this.continueIdleSession(currentSession, prompt, images, files, offTheRecord)
				return
			}

			if (task) {
				Logger.log(`[SdkController] askResponse: Resuming task ${task.taskId} before follow-up`)
				await this.tryResumeSessionFromTask(task, prompt, images, files, offTheRecord)
				return
			}

			Logger.error("[SdkController] askResponse: No active session")
			await this.abandonFollowUp("askResponse: No active session to receive the follow-up")
		})
	}

	/** Queue a follow-up onto a session whose turn is still running. */
	private async queueToActiveSession(
		activeSession: NonNullable<ReturnType<SdkSessionLifecycle["getActiveSession"]>>,
		prompt?: string,
		images?: string[],
		files?: string[],
		delivery?: "queue" | "steer",
	): Promise<void> {
		const { sdkHost, sessionId } = activeSession
		Logger.log(
			`[SdkController] Session is running - queuing follow-up message (delivery=${delivery ?? "queue"}) for session: ${sessionId}`,
		)

		this.options.sessions.setRunning(true)
		const cancellationVersion = this.options.sessions.getCancellationVersion()
		const resolvedPrompt = prompt ? await this.options.resolveContextMentions(prompt) : ""
		if (this.options.sessions.getCancellationVersion() !== cancellationVersion) return
		this.options.sessions.fireAndForgetSend(sdkHost, sessionId, resolvedPrompt, images, files, delivery ?? "queue")
	}

	/**
	 * Continue a live idle session in place instead of tearing it down and
	 * rebuilding it from task history. A bare resume (no user content) sends
	 * the synthetic resumption prompt without echoing a user bubble;
	 * user-provided content is echoed and sent as-is. If the session's abort
	 * is still settling, wait for its transcript and cleanup before resuming.
	 */
	private async continueIdleSession(
		activeSession: NonNullable<ReturnType<SdkSessionLifecycle["getActiveSession"]>>,
		prompt?: string,
		images?: string[],
		files?: string[],
		offTheRecord = false,
	): Promise<void> {
		const { sdkHost, sessionId } = activeSession
		Logger.log(`[SdkController] Continuing idle session for follow-up: ${sessionId}`)
		const cancellationVersion = this.options.sessions.getCancellationVersion()
		await this.options.sessions.waitForCancellation(sessionId)
		if (
			this.options.sessions.getCancellationVersion() !== cancellationVersion ||
			this.options.sessions.getActiveSession() !== activeSession
		)
			return

		this.options.sessions.setRunning(true)
		if (prompt?.trim() || images?.length || files?.length) {
			this.emitUserFeedback(sessionId, prompt, images, files, offTheRecord)
		}
		this.options.resetMessageTranslator()

		// A cancel during startup/editor reads never delivered the original input.
		// A bare Resume must deliver it once, including its attachments.
		const unsent = !prompt?.trim() ? this.options.sessions.getUnsentRequest(sessionId) : undefined
		const effectivePrompt = prompt?.trim() || unsent?.prompt || TASK_RESUMPTION_PROMPT
		const resolvedPrompt = await this.options.resolveContextMentions(effectivePrompt)
		if (this.options.sessions.getCancellationVersion() !== cancellationVersion) return
		this.sendTurn(sdkHost, sessionId, resolvedPrompt, images ?? unsent?.images, files ?? unsent?.files, offTheRecord)
	}

	private async tryResumeSessionFromTask(
		task: TaskProxy,
		prompt?: string,
		images?: string[],
		files?: string[],
		offTheRecord = false,
	): Promise<void> {
		try {
			await this.resumeSessionFromTask(task, prompt, images, files, offTheRecord)
		} catch (error) {
			if (this.options.getTask()?.taskId !== task.taskId) {
				// Settle the pre-set streaming phase, but do not emit the stale
				// failure into the newly displayed task's transcript.
				await this.abandonFollowUp(`Suppressing resume failure for task no longer displayed: ${task.taskId}`)
				return
			}
			Logger.error("[SdkController] Failed to resume session from task:", error)

			const errorMsg = error instanceof Error ? error.message : String(error)
			this.options.messages.emitSessionEvents(
				[
					{
						ts: Date.now(),
						type: "say",
						say: "error",
						text: `Failed to resume task: ${errorMsg}`,
						partial: false,
					},
				],
				{ type: "status", payload: { sessionId: task.taskId, status: "error" } },
			)
			this.options.onResumeFailed()
			await this.options.postStateToWebview()
		}
	}

	private async resumeSessionFromTask(
		task: TaskProxy,
		prompt?: string,
		images?: string[],
		files?: string[],
		offTheRecord = false,
	): Promise<void> {
		const taskId = task.taskId
		const cancellationVersion = this.options.sessions.getCancellationVersion()
		Logger.log(`[SdkController] Resuming session from task: ${taskId}`)

		const historyItem = await this.options.taskHistory.findHistoryItem(taskId)
		const resumeStart = await prepareTaskResumeStartInput(this.options, taskId)
		// Targeting checks below compare by taskId (logical identity): reloading
		// the same task allocates a new TaskProxy and must not cancel the
		// follow-up. Cleanup (endStartedResume) uses object identity instead.
		if (this.options.getTask()?.taskId !== taskId || this.options.sessions.getCancellationVersion() !== cancellationVersion) {
			await this.abandonFollowUp(`Task changed before resume start for ${taskId}; cancelling follow-up`)
			return
		}

		Logger.log(`[SdkController] Resuming with ${resumeStart.initialMessages?.length ?? 0} initial messages`)

		const { startResult, sdkHost } = await this.options.sessions.startNewSession({
			...resumeStart,
			interactive: true,
		})
		if (this.options.sessions.getCancellationVersion() !== cancellationVersion) {
			this.options.sessions.setRunning(false)
			return
		}

		if (this.options.getTask()?.taskId !== taskId) {
			await this.endStartedResume(sdkHost, startResult.sessionId)
			await this.abandonFollowUp(`Task changed during resume start for ${taskId}; cancelled follow-up`)
			return
		}

		try {
			if (historyItem) {
				historyItem.ts = Date.now()
				historyItem.modelId = resumeStart.config.modelId
				await this.options.taskHistory.updateTaskHistoryItem(historyItem)
				if (this.options.getTask()?.taskId !== taskId) {
					await this.endStartedResume(sdkHost, startResult.sessionId)
					await this.abandonFollowUp(`Task changed while updating history for ${taskId}; cancelled follow-up`)
					return
				}
			}

			const effectivePrompt = prompt?.trim() || TASK_RESUMPTION_PROMPT
			const resolvedPrompt = await this.options.resolveContextMentions(effectivePrompt)
			if (this.options.getTask()?.taskId !== taskId) {
				await this.endStartedResume(sdkHost, startResult.sessionId)
				await this.abandonFollowUp(`Task changed while resolving mentions for ${taskId}; cancelled follow-up`)
				return
			}

			if (task.taskId !== startResult.sessionId) {
				task.taskId = startResult.sessionId
			}
			this.options.resetMessageTranslator()

			// Echo whenever the user supplied content, including attachment-only
			// resumes, and include the attachments in the bubble. This also keeps the
			// visible transcript aligned with SDK history for edit/regenerate ordinal
			// mapping: a resumption prompt carrying user attachments is counted as a
			// visible user message, a bare resumption prompt is not.
			if (prompt?.trim() || images?.length || files?.length) {
				this.emitUserFeedback(startResult.sessionId, prompt, images, files, offTheRecord)
			}

			await this.options.postStateToWebview()
			// Compare against the original taskId: a proxy reloaded from history
			// carries it, while task.taskId may have been reassigned above.
			if (this.options.getTask()?.taskId !== taskId && this.options.getTask() !== task) {
				await this.endStartedResume(sdkHost, startResult.sessionId)
				await this.abandonFollowUp(`Task changed while posting resumed state for ${taskId}; cancelled follow-up`)
				return
			}

			if (this.options.sessions.getCancellationVersion() !== cancellationVersion) {
				this.options.sessions.setRunning(false)
				return
			}
			this.sendTurn(sdkHost, startResult.sessionId, resolvedPrompt, images, files, offTheRecord)
		} catch (error) {
			await this.endStartedResume(sdkHost, startResult.sessionId)
			throw error
		}
	}

	/** Starts a turn; a side question passes the flag, any other message the same arguments as always. */
	private sendTurn(
		sdkHost: SdkSessionHost,
		sessionId: string,
		prompt: string,
		images: string[] | undefined,
		files: string[] | undefined,
		offTheRecord: boolean,
	): void {
		if (offTheRecord) {
			this.options.sessions.fireAndForgetSend(sdkHost, sessionId, prompt, images, files, undefined, { offTheRecord: true })
		} else {
			this.options.sessions.fireAndForgetSend(sdkHost, sessionId, prompt, images, files)
		}
	}

	private async endStartedResume(sdkHost: SdkSessionHost, sessionId: string): Promise<void> {
		// startNewSession installs the session before resolving. Clear that exact
		// session synchronously, but never stop a replacement session.
		const activeSession = this.options.sessions.getActiveSession()
		if (activeSession?.sdkHost === sdkHost && activeSession.sessionId === sessionId) {
			await this.options.sessions.endActiveSession("followupTargetChanged", { awaitStop: true })
		}
	}

	/** Settle the pre-set streaming phase for a follow-up that started no turn. */
	private async abandonFollowUp(detail: string): Promise<void> {
		Logger.log(`[SdkController] ${detail}`)
		this.options.onFollowUpAbandoned()
		await this.options.postStateToWebview()
	}

	private emitUserFeedback(
		sessionId: string,
		prompt?: string,
		images?: string[],
		files?: string[],
		offTheRecord = false,
	): void {
		const hasPrompt = !!prompt?.trim()
		const hasImages = !!images?.length
		const hasFiles = !!files?.length
		if (!hasPrompt && !hasImages && !hasFiles) {
			return
		}

		const userMessage: ClineMessage = {
			ts: Date.now(),
			type: "say",
			say: "user_feedback",
			text: prompt ?? "",
			images,
			files,
			partial: false,
			...(offTheRecord ? { offTheRecord: true } : {}),
		}
		this.options.messages.appendAndEmit([userMessage], {
			type: "status",
			payload: { sessionId, status: "running" },
		})
	}
}
