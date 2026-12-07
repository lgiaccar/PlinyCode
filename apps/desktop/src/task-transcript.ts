import { randomUUID } from "node:crypto";
import type { Message, PendingMessage, Task, WorkerEvent } from "./contracts";

export const message = (role: Message["role"], text: string): Message => ({
	id: randomUUID(),
	role,
	text,
	at: Date.now(),
});

/**
 * Applies a running worker's events to its task's transcript: streamed reply
 * and thinking text, sub-agents, activity, questions and the final result.
 * Everything that reaches the task is redacted first. Process control and
 * requests the worker makes of Desktop stay with the TaskManager.
 */
export class TaskTranscript {
	private response?: Message;
	private thinking?: Message;
	private steered = false;
	constructor(
		readonly task: Task,
		readonly redact: (text: string) => string,
	) {}

	/** The agent took a steering message: show it and start a new reply. */
	steeringReceived(entry: PendingMessage) {
		const task = this.task;
		this.steered = true;
		task.pendingMessages = task.pendingMessages?.filter(
			(item) => item.id !== entry.id,
		);
		task.messages.push({
			...message("user", this.redact(entry.text)),
			id: entry.id,
		});
		task.messages.push(message("activity", "Steering received by the agent."));
		this.response = undefined;
		this.thinking = undefined;
	}

	/**
	 * Applies one event. Returns "changed" when the task must be saved now,
	 * "streamed" when a batched save is enough, or undefined when the event
	 * is not about the transcript.
	 */
	apply(
		event: WorkerEvent,
		aborted: boolean,
	): "changed" | "streamed" | undefined {
		const { task, redact } = this;
		switch (event.type) {
			case "text":
				if (event.start || !this.response) {
					this.response = message("assistant", "");
					task.messages.push(this.response);
				}
				this.response.text += event.text;
				return "streamed";
			case "thinking":
				if (event.start || !this.thinking) {
					this.thinking = message("thinking", "");
					task.messages.push(this.thinking);
				}
				this.thinking.text += event.text;
				return "streamed";
			case "context":
				task.loadedContext = JSON.parse(redact(JSON.stringify(event.context)));
				return "changed";
			case "subagent": {
				task.subagents ??= [];
				let agent = task.subagents.find((item) => item.id === event.id);
				if (!agent) {
					agent = { id: event.id, status: "running", text: "" };
					task.subagents.push(agent);
				}
				if (event.status) agent.status = event.status;
				if (event.text !== undefined)
					agent.text = redact(
						event.replace ? event.text : agent.text + event.text,
					).slice(-100_000);
				if (event.tool) agent.tool = redact(event.tool);
				if (event.inputTokens !== undefined)
					agent.inputTokens = event.inputTokens;
				if (event.outputTokens !== undefined)
					agent.outputTokens = event.outputTokens;
				return "streamed";
			}
			case "activity":
				task.messages.push({
					...message("activity", redact(event.text)),
					activityKind: event.activityKind,
				});
				return "streamed";
			case "input":
				if (aborted) return undefined;
				task.input = {
					id: event.id,
					kind: event.kind,
					text: redact(event.text),
					choices:
						event.kind === "question" ? event.choices?.map(redact) : undefined,
				};
				task.status = "needs_input";
				return "changed";
			case "done":
				if (event.text && !this.steered) {
					if (this.response) this.response.text = redact(event.text);
					else task.messages.push(message("assistant", redact(event.text)));
				}
				task.error = event.error ? redact(event.error) : undefined;
				delete task.input;
				return "changed";
			default:
				return undefined;
		}
	}
}
