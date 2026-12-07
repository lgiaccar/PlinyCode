import type { NextPromptResult } from "@plinycode/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AttachedFiles } from "./attached-files";
import { BrowserPane, useBrowserPane } from "./browser-pane";
import { ChangeReviewDialog } from "./change-review-dialog";
import { activitySummary, groupChatActivity } from "./chat-activity";
import { ChatMessage } from "./chat-message";
import { adjacentChat } from "./chat-search";
import { ChatSidebar } from "./chat-sidebar";
import { ContextControls } from "./context-controls";
import {
	type Action,
	active,
	completedAnswerId,
	freshState,
	maxPromptLength,
	type Permissions,
	type Project,
	type Settings,
	type State,
	type Task,
} from "./contracts";
import { DesktopIcon } from "./desktop-icon";
import { draftPrompt } from "./drafts";
import { FindBar } from "./find-bar";
import { maxImageBytes } from "./images";
import { BrowserSettings } from "./integration-settings";
import { McpSettings } from "./mcp-settings";
import {
	MemoryDialog,
	type MemoryRequest,
	parseMemoryCommand,
} from "./memory-dialog";
import { PendingInput } from "./pending-input";
import { PrDialog } from "./pr-dialog";
import { ProjectDialog } from "./project-dialog";
import {
	canChooseWorktree,
	memoryFolder,
	taskFolders,
} from "./project-folders";
import { RenameChatDialog } from "./rename-chat-dialog";
import { ReplyMarkdown } from "./reply-markdown";
import type { DesktopModelCatalog } from "./router-contracts";
import { ModelPicker, RouterSettings } from "./router-settings";
import { useChatScroll } from "./use-chat-scroll";
import { useCompactPaste } from "./use-compact-paste";
import { useNextPrompt } from "./use-next-prompt";
import { usePromptDraft } from "./use-prompt-draft";

const labels: Record<keyof Permissions, string> = {
	read: "Read files",
	edit: "Edit files",
	commands: "Run commands",
	web: "Web access",
	mcp: "MCP tools",
	subagents: "Delegate",
};
function permissionSummary(permissions: Permissions) {
	const categories = {
		read: "reads",
		edit: "edits",
		commands: "commands",
		web: "web access",
		mcp: "MCP tools",
		subagents: "delegation",
	} satisfies Record<keyof Permissions, string>;
	const enabled = (Object.keys(categories) as (keyof Permissions)[])
		.filter((key) => permissions[key])
		.map((key) => categories[key]);
	if (enabled.length === Object.keys(categories).length)
		return "Full Automatic";
	if (enabled.length === 0) return "Ask every time";
	if (enabled.length <= 2) return `Auto-allow ${enabled.join(" and ")}`;
	return `Auto-allow ${enabled.length} categories`;
}
function PermissionsEditor({
	value,
	disabled = false,
	onChange,
}: {
	value: Permissions;
	disabled?: boolean;
	onChange: (p: Permissions) => void;
}) {
	return (
		<div className="permissions">
			<label className="full-auto">
				<input
					type="checkbox"
					disabled={disabled}
					checked={Object.values(value).every(Boolean)}
					onChange={(e) =>
						onChange(
							Object.fromEntries(
								Object.keys(value).map((key) => [key, e.target.checked]),
							) as Permissions,
						)
					}
				/>{" "}
				Full Automatic
			</label>
			{Object.entries(labels).map(([key, label]) => (
				<label key={key}>
					<input
						type="checkbox"
						disabled={disabled}
						checked={value[key as keyof Permissions]}
						onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
					/>
					{label}
				</label>
			))}
		</div>
	);
}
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
	/** Saves pasted screenshots as attachments; returns true when the paste held images. */
	function pasteImages(event: React.ClipboardEvent<HTMLTextAreaElement>) {
		const images = Array.from(event.clipboardData.files).filter((file) =>
			["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
				file.type,
			),
		);
		if (!images.length) return false;
		event.preventDefault();
		for (const image of images)
			void image
				.arrayBuffer()
				.then((buffer) => {
					if (buffer.byteLength > maxImageBytes)
						throw new Error(
							`Pasted images must be ${maxImageBytes / 1024 / 1024} MB or smaller.`,
						);
					let binary = "";
					const bytes = new Uint8Array(buffer);
					for (let at = 0; at < bytes.length; at += 0x8000)
						binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
					return window.plinycode.invoke({
						type: "savePastedImage",
						mediaType: image.type as "image/png",
						data: btoa(binary),
					});
				})
				.then((result) => {
					const files = result.files;
					if (files?.length)
						draft.setFiles((current) => [...current, ...files]);
				})
				.catch((error) => setError(String(error)));
		return true;
	}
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
		[apiKey, setApiKey] = useState(""),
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
	const completedMessageId = completedAnswerId(task);
	const suggestionKey =
		draft.ready && completedMessageId && task
			? `${task.id}:${completedMessageId}`
			: undefined;
	const requestSuggestion = useCallback(
		async (force: boolean): Promise<NextPromptResult> => {
			if (!selected || !completedMessageId)
				return { status: "error", prompts: [] };
			const result = await window.plinycode.invoke({
				type: "suggestNextPrompt",
				force,
				id: selected,
				messageId: completedMessageId,
			});
			return result.suggestedPrompt ?? { status: "error", prompts: [] };
		},
		[selected, completedMessageId],
	);
	const suggestion = useNextPrompt(
		suggestionKey,
		(!!prompt && !draft.recalling) || !!draft.files.length || !!busy,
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
						<header>
							<div>
								<div className="eyebrow">
									{project?.name} /{" "}
									{task.worktree
										? "ISOLATED WORKTREE"
										: (task.folders?.length ?? 1) > 1
											? `${task.folders?.length} PROJECT FOLDERS`
											: "PROJECT FOLDER"}
								</div>
								<h1>{task.title}</h1>
								{!task.worktree && (task.folders?.length ?? 0) > 1 && (
									<small>Edits apply directly to these project folders.</small>
								)}
							</div>
							<div className="header-actions">
								<span className={`badge ${task.status}`}>
									{task.status.replaceAll("_", " ")}
								</span>
								{project && taskFolders(task, project).length > 1 ? (
									<select
										aria-label="Open project folder"
										value=""
										onChange={(event) => {
											if (event.target.value)
												void invoke({
													type: "openFolder",
													id: task.id,
													folder: event.target.value,
												});
										}}
									>
										<option value="">Open folder...</option>
										{taskFolders(task, project).map((folder) => (
											<option key={folder} value={folder}>
												{folder}
											</option>
										))}
									</select>
								) : (
									<button
										type="button"
										onClick={() => invoke({ type: "openFolder", id: task.id })}
									>
										Open folder ↗
									</button>
								)}
								<button type="button" onClick={() => setReviewTaskId(task.id)}>
									Review diff
								</button>
								<button
									type="button"
									disabled={!task.messages.length}
									onClick={() =>
										invoke({ type: "exportMarkdown", id: task.id })
									}
								>
									Export Markdown
								</button>
								{task.worktree && (
									<button
										type="button"
										disabled={busy}
										onClick={() => setPrTaskId(task.id)}
									>
										Create PR
									</button>
								)}
							</div>
						</header>
						{task.branch && (
							<div className="branch">
								<strong className="branch-name">
									<DesktopIcon name="branch" />
									{task.branch}
								</strong>
								<span title={task.cwd}>{task.cwd}</span>
							</div>
						)}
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
								{task.messages.length === 0 && (
									<div className="welcome">
										<span className="spark">✳</span>
										<h2>What are we building?</h2>
										<p>
											Ask PlinyCode to explore this project, implement a change,
											<br />
											or investigate a failing test.
										</p>
										<div className="suggestions">
											{[
												"Explain the project structure",
												"Find and fix a failing test",
												"Review recent changes",
											].map((text) => (
												<button
													type="button"
													key={text}
													onClick={() => setPrompt(text)}
												>
													{text} ↗
												</button>
											))}
										</div>
										<p className="quiet">
											{task.worktree
												? project?.worktreeSource === "local"
													? "A separate worktree starts from a local branch commit. Uncommitted changes stay in the original folder."
													: "A fresh remote branch is fetched when the first task starts."
												: "Edits apply directly to the project folders. Chats sharing a folder run one at a time."}
										</p>
									</div>
								)}
								{groupChatActivity(
									task.messages,
									state.settings.alwaysHideThinking,
								).map((entry) =>
									"entries" in entry ? (
										<details
											className="activity-group"
											key={entry.entries[0].id}
										>
											<summary>
												Activity · {activitySummary(entry.counts)}
											</summary>
											<ul>
												{entry.entries.map((item) => (
													<li key={item.id}>{item.text}</li>
												))}
											</ul>
										</details>
									) : entry.role === "activity" ? (
										<div
											className={
												entry.activityKind === "error"
													? "task-error"
													: "activity"
											}
											key={entry.id}
										>
											{entry.text}
										</div>
									) : entry.role === "thinking" ? (
										<details className="thinking" key={entry.id}>
											<summary>Thinking</summary>
											<div>
												<ReplyMarkdown text={entry.text} invoke={invoke} />
											</div>
										</details>
									) : (
										<ChatMessage
											key={entry.id}
											entry={entry}
											taskId={task.id}
											busy={
												!!busy ||
												(state.commands ?? []).some(
													(command) =>
														command.taskId === task.id &&
														command.status === "running",
												)
											}
											invoke={invoke}
										/>
									),
								)}
								{task.error && <div className="task-error">{task.error}</div>}
								{task.input && (
									<PendingInput
										key={task.input.id}
										input={task.input}
										card={inputCard}
										onReply={(value) =>
											invoke({
												type: "reply",
												id: task.id,
												inputId: task.input!.id,
												value,
											})
										}
									/>
								)}
								{(task.subagents ?? []).map((agent) => (
									<details className="subagent-card" key={agent.id}>
										<summary>
											Sub-agent · {agent.status} · {agent.id}
										</summary>
										{agent.tool && <p>Latest tool: {agent.tool}</p>}
										<div className="subagent-output">
											<ReplyMarkdown text={agent.text} invoke={invoke} />
										</div>
										{agent.inputTokens !== undefined && (
											<small>
												Tokens: {agent.inputTokens} input /{" "}
												{agent.outputTokens ?? 0} output
											</small>
										)}
									</details>
								))}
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
						<div className="command-panel">
							{(state.commands ?? [])
								.filter((command) => command.taskId === task.id)
								.map((command) => (
									<details key={command.id}>
										<summary>
											Command · {command.status} ·{" "}
											{command.command.slice(0, 90)}
										</summary>
										<pre>{command.output || "Waiting for output…"}</pre>
										{command.status === "running" && (
											<button
												type="button"
												onClick={() =>
													invoke({
														type: "stopCommand",
														id: task.id,
														commandId: command.id,
													})
												}
											>
												Stop command
											</button>
										)}
										<small>Most recent output (up to 100,000 characters)</small>
									</details>
								))}
						</div>
						<div className="composer-area">
							<div className="pending-messages">
								{(task.pendingMessages ?? []).map((entry) => (
									<div className="pending-message" key={entry.id}>
										<strong>
											{entry.status === "held"
												? "Not resent — review before sending"
												: entry.status === "sending"
													? "Waiting for agent boundary"
													: entry.delivery === "steer"
														? "Steering queued"
														: "Follow-up queued"}
										</strong>
										<pre>{entry.text}</pre>
										{entry.status !== "sending" && (
											<>
												<button
													type="button"
													disabled={
														!!prompt ||
														!!draft.files.length ||
														!draft.ready ||
														sending
													}
													onClick={() =>
														void movePendingToDraft(entry.id, entry.text)
													}
												>
													Move to draft
												</button>
												<button
													type="button"
													onClick={() =>
														invoke({
															type: "removePending",
															id: task.id,
															messageId: entry.id,
														})
													}
												>
													Remove
												</button>
											</>
										)}
									</div>
								))}
							</div>
							<form
								className="composer"
								onSubmit={(event) => {
									event.preventDefault();
									void submit();
								}}
							>
								{project && (
									<div className="composer-destination">
										<span title={taskFolders(task, project).join("\n")}>
											{task.worktree
												? "Isolated worktree"
												: taskFolders(task, project).length > 1
													? "Project folders"
													: "Project folder"}
											{" · "}
											{task.branch ?? project.name}
										</span>
										{canChooseWorktree(task, project) && (
											<label>
												<input
													type="checkbox"
													checked={
														pendingWorktree?.id === task.id
															? pendingWorktree.checked
															: task.worktree
													}
													disabled={sending || !!pendingWorktree}
													onChange={async (event) => {
														const checked = event.target.checked;
														setPendingWorktree({ id: task.id, checked });
														setCached(false);
														await invoke({
															type: "setWorktree",
															id: task.id,
															worktree: checked,
														});
														setPendingWorktree(undefined);
													}}
												/>{" "}
												Run in worktree
											</label>
										)}
										{task.worktree &&
											project?.worktreeSource !== "local" &&
											!task.cwd && (
												<label>
													<input
														type="checkbox"
														checked={cached}
														onChange={(e) => setCached(e.target.checked)}
													/>{" "}
													Explicitly use last fetched revision
												</label>
											)}
									</div>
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
										busy
											? "Correct this task or queue a follow-up…"
											: suggestion.text || "Message PlinyCode…"
									}
									value={compactPaste.value}
									disabled={!draft.ready}
									onChange={(e) => {
										suggestion.dismiss();
										setMemoryNotice(undefined);
										compactPaste.onChange(e.target.value);
									}}
									onPaste={(e) => {
										if (pasteImages(e)) suggestion.dismiss();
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
				<div className="modal-backdrop">
					<section className="modal">
						<h2>App settings</h2>
						<section className="memory-settings" aria-label="Memory">
							<h3>Memory</h3>
							<label>
								<input
									type="checkbox"
									checked={settings.memoryEnabled}
									onChange={(event) =>
										setSettings({
											...settings,
											memoryEnabled: event.target.checked,
										})
									}
								/>
								Use memory in Desktop chats
							</label>
							<p>
								Desktop and VS Code share saved memories on this computer. Use
								/remember to save an entry and /forget to find one to remove.
							</p>
							<button
								type="button"
								onClick={() =>
									setMemoryPanel({
										request: { kind: "manage" },
										taskId: selected,
									})
								}
							>
								Manage memories
							</button>
						</section>
						<label>
							<input
								type="checkbox"
								checked={settings.alwaysHideThinking}
								onChange={(event) =>
									setSettings({
										...settings,
										alwaysHideThinking: event.target.checked,
									})
								}
							/>{" "}
							Always hide thinking
						</label>
						<label>
							<input
								type="checkbox"
								checked={settings.autoCheckUpdates}
								onChange={(event) =>
									setSettings({
										...settings,
										autoCheckUpdates: event.target.checked,
									})
								}
							/>{" "}
							Check for Desktop updates automatically
						</label>
						<label>
							<input
								type="checkbox"
								checked={settings.notifyTasks}
								onChange={(event) =>
									setSettings({
										...settings,
										notifyTasks: event.target.checked,
									})
								}
							/>{" "}
							Notify me when a task finishes, fails or needs an answer
						</label>
						<p>
							Updates download and install only when you choose. DEB updates may
							request your administrator password.
						</p>
						<p>
							New tasks inherit these defaults. Existing tasks keep their own
							permissions.
						</p>
						<PermissionsEditor
							value={settings.permissions}
							onChange={(permissions) =>
								setSettings({ ...settings, permissions })
							}
						/>
						<ModelPicker
							label="Default model"
							catalog={modelCatalog}
							value={settings.model}
							onChange={(model) => setSettings({ ...settings, model })}
						/>
						{modelCatalog && (
							<RouterSettings
								catalog={modelCatalog}
								orders={settings.routerOrders ?? {}}
								onChange={(routerOrders) =>
									setSettings({ ...settings, routerOrders })
								}
							/>
						)}
						<div className="row">
							<label>
								Sub-agent concurrency
								<input
									type="number"
									min="1"
									max="6"
									value={settings.subagents.maxConcurrent}
									onChange={(e) =>
										setSettings({
											...settings,
											subagents: {
												...settings.subagents,
												maxConcurrent: Number(e.target.value),
											},
										})
									}
								/>
							</label>
							<label>
								Delegation depth
								<input
									type="number"
									min="1"
									max="2"
									value={settings.subagents.maxDepth}
									onChange={(e) =>
										setSettings({
											...settings,
											subagents: {
												...settings.subagents,
												maxDepth: Number(e.target.value),
											},
										})
									}
								/>
							</label>
						</div>
						<McpSettings state={state} onState={setState} />
						<BrowserSettings />
						<h3>Pliny credentials</h3>
						<p>
							{credential
								? "A Pliny credential is available."
								: "Add your Pliny API key to start tasks."}{" "}
							Secure storage is shared with the CLI. Environment credentials
							take precedence.
						</p>
						<div className="row">
							<input
								type="password"
								aria-label="Pliny API key"
								autoComplete="off"
								value={apiKey}
								onChange={(e) => setApiKey(e.target.value)}
							/>
							<button
								type="button"
								disabled={!apiKey.trim()}
								onClick={async () => {
									if (await invoke({ type: "saveKey", key: apiKey }))
										setApiKey("");
								}}
							>
								Save key
							</button>
						</div>
						<p className="quiet">
							Desktop preview: browser connection, MCP setup and PR controls are
							tracked in the implementation plan.
						</p>
						<div className="modal-actions">
							<button
								type="button"
								onClick={() => {
									setSettings(undefined);
									setApiKey("");
								}}
							>
								Cancel
							</button>
							<button
								type="button"
								className="send"
								onClick={async () => {
									if (await invoke({ type: "settings", settings }))
										setSettings(undefined);
								}}
							>
								Save defaults
							</button>
						</div>
					</section>
				</div>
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
