import type { RefObject } from "react";
import { activitySummary, groupChatActivity } from "./chat-activity";
import { ChatMessage } from "./chat-message";
import type { Action, Project, State, Task } from "./contracts";
import { PendingInput } from "./pending-input";
import { ReplyMarkdown } from "./reply-markdown";

/** The open chat's messages, activity, question card and sub-agents. */
export function ChatTranscript({
	task,
	project,
	state,
	busy,
	invoke,
	inputCard,
	setPrompt,
}: {
	task: Task;
	project?: Project;
	state: State;
	busy: boolean;
	invoke: (action: Action) => Promise<boolean>;
	inputCard: RefObject<HTMLElement>;
	setPrompt: (prompt: string) => void;
}) {
	return (
		<>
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
							<button type="button" key={text} onClick={() => setPrompt(text)}>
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
			{groupChatActivity(task.messages, state.settings.alwaysHideThinking).map(
				(entry) =>
					"entries" in entry ? (
						<details className="activity-group" key={entry.entries[0].id}>
							<summary>Activity · {activitySummary(entry.counts)}</summary>
							<ul>
								{entry.entries.map((item) => (
									<li key={item.id}>{item.text}</li>
								))}
							</ul>
						</details>
					) : entry.role === "activity" ? (
						<div
							className={
								entry.activityKind === "error" ? "task-error" : "activity"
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
										command.taskId === task.id && command.status === "running",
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
							Tokens: {agent.inputTokens} input / {agent.outputTokens ?? 0}{" "}
							output
						</small>
					)}
				</details>
			))}
		</>
	);
}
