import type { NextPromptResult } from "@plinycode/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppSettingsDialog } from "./app-settings-dialog";
import { AttachedFiles } from "./attached-files";
import { BrowserPane, useBrowserPane } from "./browser-pane";
import { ChangeReviewDialog } from "./change-review-dialog";
import { ChatHeader } from "./chat-header";
import { adjacentChat } from "./chat-search";
import { ChatSidebar } from "./chat-sidebar";
import { ChatTranscript } from "./chat-transcript";
import { CommandPanel } from "./command-panel";
import { ComposerDestination } from "./composer-destination";
import { ContextControls } from "./context-controls";
import {
	type Action,
	active,
	freshState,
	maxPromptLength,
	nextPromptTurn,
	type Project,
	type Settings,
	type State,
	type Task,
} from "./contracts";
import { DesktopIcon } from "./desktop-icon";
import { draftPrompt } from "./drafts";
import { FindBar } from "./find-bar";
import {
	MemoryDialog,
	type MemoryRequest,
	parseMemoryCommand,
} from "./memory-dialog";
import { pasteImages } from "./paste-images";
import { PendingMessages } from "./pending-messages";
import { PermissionsEditor, permissionSummary } from "./permissions-editor";
import { PrDialog } from "./pr-dialog";
import { ProjectDialog } from "./project-dialog";
import { memoryFolder } from "./project-folders";
import { RenameChatDialog } from "./rename-chat-dialog";
import type { DesktopModelCatalog } from "./router-contracts";
import { ModelPicker } from "./router-settings";
import { useChatScroll } from "./use-chat-scroll";
import { useCompactPaste } from "./use-compact-paste";
import { useNextPrompt } from "./use-next-prompt";
import { usePromptDraft } from "./use-prompt-draft";

function App() {
	const browser = useBrowserPane();
	const [contextDialogOpen, setContextDialogOpen] = useState(false);
	const [memoryPanel, setMemoryPanel] = useState<{
		request: MemoryRequest;
		taskId?: string;
		revision?: number;
	}>();
	const [memoryNotice, setMemoryNotice] = useState<{
		taskId?: string;
		message: string;
	}>();
	const [renamingChat, setRenamingChat] =
		useState<Pick<Task, "id" | "title">>();
	const [prTaskId, setPrTaskId] = useState<string>();
	const [modelCatalog, setModelCatalog] = useState<DesktopModelCatalog>();
	async function attachFiles() {
		try {
			const result = await window.plinycode.invoke({ type: "attachFiles" });
			const files = result.files;
			if (files?.length) draft.setFiles((current) => [...current, ...files]);
		} catch (error) {
			setError(String(error));
		}
	}
	const [state, setState] = useState<State>(freshState),
		[selected, select] = useState<string>(),
		[error, setError] = useState(""),
		[settings, setSettings] = useState<Settings>(),
		[projectSettings, setProjectSettings] = useState<Project | "new">(),
		[reviewTaskId, setReviewTaskId] = useState<string>(),
		[credential, setCredential] = useState(false),
		[cached, setCached] = useState(false);
	const draft = usePromptDraft(selected);
	const { prompt, setPrompt } = draft;
	const hasDraft = !!prompt.trim() || draft.files.length > 0;
	const [composerPanel, setComposerPanel] = useState<{
		id: string;
		kind: "permissions" | "tools";
	}>();
	function toggleComposerPanel(id: string, kind: "permissions" | "tools") {
		setComposerPanel((panel) =>
			panel?.id === id && panel.kind === kind ? undefined : { id, kind },
		);
	}
	const memoryCommand = parseMemoryCommand(prompt);
	const composer = useRef<HTMLTextAreaElement>(null);
	const compactPaste = useCompactPaste(
		prompt,
		setPrompt,
		selected,
		composer,
		maxPromptLength,
	);
	const scroll = useChatScroll(selected);
	const [terminalTaskId, setTerminalTaskId] = useState<string>();
	const [finding, setFinding] = useState(false);
	const [searchFocus, setSearchFocus] = useState(0);
	function openChat(chat: Task) {
		select(chat.id);
		setCached(false);
		setInputJump(
			chat.input ? { taskId: chat.id, inputId: chat.input.id } : undefined,
		);
	}
	function newChat(project: Project) {
		void invoke({ type: "createTask", projectId: project.id, worktree: false });
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: closing find on chat change only.
	useEffect(() => setFinding(false), [selected]);
	// App-wide shortcuts; Ctrl on Windows and Linux, Cmd on macOS.
	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			if (event.defaultPrevented || event.isComposing) return;
			const mod = event.ctrlKey || event.metaKey;
			const key = event.key.toLowerCase();
			const current = state.tasks.find((item) => item.id === selected);
			if (mod && !event.shiftKey && !event.altKey && key === "k") {
				event.preventDefault();
				setSearchFocus((count) => count + 1);
			} else if (mod && !event.shiftKey && !event.altKey && key === "f") {
				if (!current) return;
				event.preventDefault();
				setFinding(true);
			} else if (mod && !event.shiftKey && !event.altKey && key === "n") {
				const project =
					state.projects.find((item) => item.id === current?.projectId) ??
					state.projects.find((item) => !item.archived);
				if (!project || project.archived) return;
				event.preventDefault();
				newChat(project);
			} else if (mod && !event.shiftKey && !event.altKey && key === "l") {
				event.preventDefault();
				composer.current?.focus();
			} else if (
				event.altKey &&
				!mod &&
				!event.shiftKey &&
				(event.key === "ArrowUp" || event.key === "ArrowDown")
			) {
				const next = adjacentChat(
					state,
					selected,
					event.key === "ArrowDown" ? 1 : -1,
				);
				if (!next) return;
				event.preventDefault();
				openChat(next);
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});
	const submitting = useRef(false);
	const [sending, setSending] = useState(false);
	const [pendingWorktree, setPendingWorktree] = useState<{
		id: string;
		checked: boolean;
	}>();
	const [selectingAgent, setSelectingAgent] = useState<string>();
	const onSelectingAgent = useCallback((id: string, selecting: boolean) => {
		setSelectingAgent((current) =>
			selecting ? id : current === id ? undefined : current,
		);
	}, []);
	const task = state.tasks.find((item) => item.id === selected),
		project = state.projects.find((item) => item.id === task?.projectId);
	const inputCard = useRef<HTMLElement>(null);
	const [inputJump, setInputJump] = useState<{
		taskId: string;
		inputId: string;
	}>();
	const { reveal } = scroll;
	useEffect(() => {
		if (
			inputJump?.taskId === task?.id &&
			inputJump?.inputId === task?.input?.id &&
			inputCard.current
		) {
			reveal(inputCard.current);
		}
	}, [inputJump, task?.id, task?.input?.id, reveal]);
	const busy = task && active(task);
	const turn = task && nextPromptTurn(task);
	const turnId = turn?.id;
	const suggestionKey =
		draft.ready && turnId && task ? `${task.id}:${turnId}` : undefined;
	const requestSuggestion = useCallback(
		async (force: boolean): Promise<NextPromptResult> => {
			if (!selected || !turnId) return { status: "error", prompts: [] };
			const result = await window.plinycode.invoke({
				type: "suggestNextPrompt",
				force,
				id: selected,
				messageId: turnId,
			});
			return result.suggestedPrompt ?? { status: "error", prompts: [] };
		},
		[selected, turnId],
	);
	const suggestion = useNextPrompt(
		suggestionKey,
		(!!prompt && !draft.recalling) || !!draft.files.length,
		!!turn?.completed,
		requestSuggestion,
		draft.recalling,
	);
	const invoke = useCallback(async (action: Action) => {
		try {
			setError("");
			const result = await window.plinycode.invoke(action);
			setState(result.state);
			if (result.selectedTask) select(result.selectedTask);
			if (result.credentialAvailable !== undefined)
				setCredential(result.credentialAvailable);
			return true;
		} catch (failure) {
			setError(String(failure instanceof Error ? failure.message : failure));
			return false;
		}
	}, []);
	useEffect(() => {
		void invoke({ type: "snapshot" });
		void window.plinycode
			.invoke({ type: "models" })
			.then((result) => setModelCatalog(result.modelCatalog))
			.catch((error) => setError(String(error)));
		return window.plinycode.subscribe(setState);
	}, [invoke]);
	useEffect(() => window.plinycode.subscribeSelect(select), []);
	async function submit(delivery: "queue" | "steer" = "steer") {
		if (
			!task ||
			!hasDraft ||
			!draft.ready ||
			submitting.current ||
			pendingWorktree?.id === task.id ||
			selectingAgent === task.id
		)
			return;
		submitting.current = true;
		setSending(true);
		const submitted = draft.capture();
		draft.invalidate();
		try {
			if (memoryCommand) {
				setMemoryNotice(undefined);
				if (!state.settings.memoryEnabled) {
					setError(
						"Memory is off. Enable it in Settings → Memory to use /remember and /forget.",
					);
					return;
				}
				setError("");
				setMemoryPanel({
					request: memoryCommand,
					taskId: task.id,
					revision: submitted.revision,
				});
				return;
			}
			const message = draftPrompt(submitted);
			if (message.trim().length > maxPromptLength) {
				setError(
					"The message and its file references exceed 200,000 characters. Shorten it or remove a file.",
				);
				return;
			}
			if (
				await invoke({
					type: "send",
					id: task.id,
					prompt: message,
					cached,
					delivery,
				})
			)
				draft.clearIfUnchanged(submitted.revision);
		} finally {
			submitting.current = false;
			setSending(false);
		}
	}
	async function movePendingToDraft(id: string, text: string) {
		const current = draft.capture();
		if (
			!task ||
			!draft.ready ||
			submitting.current ||
			current.text ||
			current.files?.length
		)
			return;
		submitting.current = true;
		setSending(true);
		try {
			// Persist the draft before removing the recoverable queued entry.
			if (!(await draft.restorePrompt(text))) return;
			if (
				!(await invoke({ type: "removePending", id: task.id, messageId: id }))
			)
				draft.clearIfUnchanged(current.revision + 1);
		} finally {
			submitting.current = false;
			setSending(false);
		}
	}
	return (
		<div className="app">
			<ChatSidebar
				state={state}
				selected={selected}
				browserVisible={!!browser.state?.visible}
				searchFocus={searchFocus}
				onSelect={openChat}
				onProject={setProjectSettings}
				onNewChat={newChat}
				onRename={(chat) => setRenamingChat({ id: chat.id, title: chat.title })}
				onSettings={() => setSettings(structuredClone(state.settings))}
				onBrowser={() =>
					void browser.command({
						operation: "show",
						visible: !browser.state?.visible,
					})
				}
			/>
			<main>
				{task ? (
					<>
						<ChatHeader
							task={task}
							project={project}
							busy={!!busy}
							invoke={invoke}
							terminalOpen={terminalTaskId === task.id}
							onToggleTerminal={() =>
								setTerminalTaskId((id) =>
									id === task.id ? undefined : task.id,
								)
							}
							onReview={() => setReviewTaskId(task.id)}
							onCreatePr={() => setPrTaskId(task.id)}
						/>
						{finding && (
							<FindBar
								container={scroll.container}
								version={task.messages}
								onClose={() => setFinding(false)}
							/>
						)}
						<div
							className="conversation"
							ref={scroll.container}
							onScroll={scroll.onScroll}
						>
							<div ref={scroll.content}>
								<ChatTranscript
									task={task}
									project={project}
									state={state}
									busy={!!busy}
									invoke={invoke}
									inputCard={inputCard}
									setPrompt={setPrompt}
								/>
							</div>
						</div>
						{scroll.away && (
							<button
								className="jump-latest"
								type="button"
								onClick={scroll.jump}
							>
								Jump to latest
							</button>
						)}
						{terminalTaskId === task.id && (
							<CommandPanel state={state} task={task} invoke={invoke} />
						)}
						<div className="composer-area">
							<PendingMessages
								task={task}
								moveDisabled={
									!!prompt || !!draft.files.length || !draft.ready || sending
								}
								movePendingToDraft={movePendingToDraft}
								invoke={invoke}
							/>
							<form
								className="composer"
								onSubmit={(event) => {
									event.preventDefault();
									void submit();
								}}
							>
								{project && (
									<ComposerDestination
										task={task}
										project={project}
										pendingWorktree={pendingWorktree}
										setPendingWorktree={setPendingWorktree}
										sending={sending}
										cached={cached}
										setCached={setCached}
										invoke={invoke}
									/>
								)}
								<AttachedFiles
									files={draft.files}
									remove={(file) =>
										draft.setFiles((files) =>
											files.filter((path) => path !== file),
										)
									}
								/>
								{compactPaste.blocks.length > 0 && (
									<div className="pasted-blocks">
										{compactPaste.blocks.map((block) => (
											<button
												key={block.label}
												type="button"
												onClick={compactPaste.expand}
												title="Show and edit the complete pasted text. The full text is sent to the model."
											>
												{block.label} · Expand
											</button>
										))}
									</div>
								)}
								<textarea
									ref={composer}
									aria-label="Message PlinyCode"
									maxLength={maxPromptLength}
									placeholder={
										suggestion.text ||
										(busy
											? "Correct this task or queue a follow-up…"
											: "Message PlinyCode…")
									}
									value={compactPaste.value}
									disabled={!draft.ready}
									onChange={(e) => {
										suggestion.dismiss();
										setMemoryNotice(undefined);
										compactPaste.onChange(e.target.value);
									}}
									onPaste={(e) => {
										if (
											pasteImages(
												e,
												(files) =>
													draft.setFiles((current) => [...current, ...files]),
												(error) => setError(String(error)),
											)
										)
											suggestion.dismiss();
										else if (compactPaste.onPaste(e)) suggestion.dismiss();
									}}
									onCopy={compactPaste.onCopy}
									onCut={(e) => {
										suggestion.dismiss();
										compactPaste.onCut(e);
									}}
									onKeyDown={(e) => {
										if (
											(e.key === "ArrowUp" || e.key === "ArrowDown") &&
											!e.nativeEvent.isComposing &&
											!e.shiftKey &&
											!e.altKey &&
											!e.ctrlKey &&
											!e.metaKey &&
											e.currentTarget.selectionStart ===
												e.currentTarget.selectionEnd &&
											draft.recall(task.messages, e.key === "ArrowUp" ? -1 : 1)
										) {
											e.preventDefault();
											return;
										}
										if (
											(suggestion.text || suggestion.feedback) &&
											!e.nativeEvent.isComposing
										) {
											if (e.key === "Escape") {
												suggestion.dismiss();
												e.preventDefault();
												return;
											}
											if (
												suggestion.text &&
												(e.key === "ArrowLeft" || e.key === "ArrowRight") &&
												!e.shiftKey &&
												!e.ctrlKey &&
												!e.metaKey &&
												!e.altKey
											) {
												e.preventDefault();
												suggestion.cycle(e.key === "ArrowRight" ? 1 : -1);
												return;
											}
											if (
												suggestion.text &&
												e.key === "Tab" &&
												!e.shiftKey &&
												!e.ctrlKey &&
												!e.metaKey &&
												!e.altKey
											) {
												e.preventDefault();
												setPrompt(suggestion.text);
												suggestion.dismiss();
												return;
											}
										}
										if (
											e.key === "Enter" &&
											!e.shiftKey &&
											!e.nativeEvent.isComposing
										) {
											e.preventDefault();
											if (draft.ready && !sending && hasDraft)
												e.currentTarget.form?.requestSubmit();
										}
									}}
								/>
								{(suggestion.text || suggestion.feedback) && (
									<output className="composer-note">
										{suggestion.text
											? `← ${suggestion.index + 1}/${suggestion.count} → · Tab to accept · Esc to dismiss`
											: suggestion.feedback}
									</output>
								)}
								<div className="composer-controls">
									<button
										type="button"
										disabled={!draft.ready}
										onClick={attachFiles}
									>
										Attach files
									</button>
									<ModelPicker
										compact
										label="Model"
										catalog={modelCatalog}
										disabled={!!busy}
										value={task.model}
										onChange={(model) =>
											void invoke({
												type: "configureTask",
												id: task.id,
												model,
												permissions: task.permissions,
											})
										}
									/>
									<button
										type="button"
										className="composer-disclosure"
										aria-label="Task permissions"
										aria-describedby="composer-permission-summary"
										aria-controls="composer-permissions"
										aria-expanded={
											composerPanel?.id === task.id &&
											composerPanel.kind === "permissions"
										}
										onClick={() => toggleComposerPanel(task.id, "permissions")}
									>
										<span id="composer-permission-summary">
											{permissionSummary(task.permissions)}
										</span>
										<DesktopIcon name="chevron-down" />
									</button>
									<div
										id="composer-permissions"
										className="composer-panel"
										hidden={
											composerPanel?.id !== task.id ||
											composerPanel.kind !== "permissions"
										}
									>
										<PermissionsEditor
											value={task.permissions}
											disabled={!!busy}
											onChange={(permissions) =>
												invoke({
													type: "configureTask",
													id: task.id,
													permissions,
													model: task.model,
												})
											}
										/>
									</div>
									<button
										type="button"
										className="composer-disclosure"
										aria-label="Composer tools"
										aria-controls="composer-tools"
										aria-expanded={
											composerPanel?.id === task.id &&
											composerPanel.kind === "tools"
										}
										onClick={() => toggleComposerPanel(task.id, "tools")}
									>
										{task.agent || "Tools"} <DesktopIcon name="chevron-down" />
									</button>
									<div
										id="composer-tools"
										className="composer-panel"
										hidden={
											composerPanel?.id !== task.id ||
											composerPanel.kind !== "tools"
										}
									>
										<ContextControls
											key={task.id}
											task={task}
											invoke={invoke}
											onSelecting={onSelectingAgent}
											onDialogOpenChange={setContextDialogOpen}
										/>
										{draft.canUndo && (
											<button type="button" onClick={draft.undo}>
												Undo improvement
											</button>
										)}
										<button
											type="button"
											disabled={
												!draft.ready ||
												draft.improving ||
												suggestion.pending ||
												(!prompt.trim() && !suggestion.canGenerate)
											}
											onClick={(event) => {
												if (prompt.trim()) void draft.improve();
												else {
													event.currentTarget.form
														?.querySelector("textarea")
														?.focus();
													void suggestion.generate();
												}
											}}
											title={
												prompt.trim()
													? "Improve the draft with a free model without sending it"
													: "Generate fresh next-prompt suggestions from this conversation"
											}
										>
											{draft.improving
												? "Improving…"
												: prompt.trim()
													? "Improve prompt"
													: suggestion.text
														? "Generate alternatives"
														: "Suggest prompt"}
										</button>
									</div>
									{busy && (
										<>
											{!memoryCommand && (
												<button
													type="button"
													disabled={
														!draft.ready ||
														sending ||
														selectingAgent === task.id ||
														!hasDraft
													}
													onClick={() => void submit("queue")}
												>
													Queue follow-up
												</button>
											)}
											<button
												type="button"
												className="stop"
												onClick={() => invoke({ type: "cancel", id: task.id })}
											>
												Stop
											</button>
										</>
									)}
									<button
										type="submit"
										className="send"
										disabled={
											!draft.ready ||
											sending ||
											pendingWorktree?.id === task.id ||
											selectingAgent === task.id ||
											!hasDraft
										}
									>
										{memoryCommand
											? memoryCommand.kind === "remember"
												? "Remember…"
												: "Forget…"
											: busy
												? "Steer task"
												: "Send ↑"}
									</button>
								</div>
								{draft.error && <div role="alert">{draft.error}</div>}
								{memoryNotice && memoryNotice.taskId === task.id && (
									<output className="composer-note">
										{memoryNotice.message}
									</output>
								)}
							</form>
							<div className="composer-note">
								<span>
									{busy
										? "Enter to steer at the next safe boundary"
										: "Enter to send"}{" "}
									· Shift+Enter for a new line
								</span>
							</div>
						</div>
					</>
				) : (
					<div className="empty-state">
						<span className="spark">✳</span>
						<h1>A workspace for your ideas.</h1>
						<p>
							Open a project to start a conversation.
							<br />
							Your chats stay here when you return.
						</p>
						<button
							type="button"
							className="send"
							onClick={() => setProjectSettings("new")}
						>
							Choose a project folder
						</button>
					</div>
				)}
				{error && (
					<div className="error-toast" role="alert">
						{error}
						<button type="button" onClick={() => setError("")}>
							×
						</button>
					</div>
				)}
			</main>
			<BrowserPane
				browser={browser}
				covered={
					!!(
						settings ||
						contextDialogOpen ||
						memoryPanel ||
						projectSettings ||
						reviewTaskId ||
						prTaskId ||
						renamingChat
					)
				}
				owner={
					state.tasks.find((item) => item.id === browser.state?.owner)?.title
				}
			/>
			{renamingChat && (
				<RenameChatDialog
					chat={renamingChat}
					onState={setState}
					onClose={() => setRenamingChat(undefined)}
				/>
			)}
			{settings && (
				<AppSettingsDialog
					settings={settings}
					setSettings={setSettings}
					state={state}
					setState={setState}
					modelCatalog={modelCatalog}
					credential={credential}
					invoke={invoke}
					onManageMemories={() =>
						setMemoryPanel({ request: { kind: "manage" }, taskId: selected })
					}
				/>
			)}
			{prTaskId && state.tasks.find((task) => task.id === prTaskId) && (
				<PrDialog
					task={state.tasks.find((task) => task.id === prTaskId)!}
					onState={setState}
					close={() => setPrTaskId(undefined)}
				/>
			)}
			{memoryPanel && (
				<MemoryDialog
					id={memoryPanel.taskId}
					folder={
						task && project && memoryPanel.taskId === task.id
							? memoryFolder(task, project.path)
							: undefined
					}
					request={memoryPanel.request}
					onClose={(message) => {
						if (
							message &&
							memoryPanel.taskId === selected &&
							memoryPanel.revision !== undefined
						) {
							draft.clearIfUnchanged(memoryPanel.revision, true);
							setMemoryNotice({ taskId: selected, message });
						}
						setMemoryPanel(undefined);
					}}
				/>
			)}
			{projectSettings && (
				<ProjectDialog
					key={projectSettings === "new" ? "new" : projectSettings.id}
					project={projectSettings === "new" ? undefined : projectSettings}
					onState={setState}
					onResult={(result) => {
						setState(result.state);
						select(
							(previous) =>
								result.selectedTask ??
								(result.state.tasks.some((task) => task.id === previous)
									? previous
									: undefined),
						);
					}}
					close={() => setProjectSettings(undefined)}
				/>
			)}
			{task && project && reviewTaskId === task.id && (
				<ChangeReviewDialog
					key={task.id}
					task={task}
					project={project}
					close={() => setReviewTaskId(undefined)}
					openPr={() => {
						setReviewTaskId(undefined);
						setPrTaskId(task.id);
					}}
				/>
			)}
		</div>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
