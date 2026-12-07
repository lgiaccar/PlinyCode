import type { Task, TaskStatus } from "./contracts";

/** A task change worth telling the user about while Desktop is not in front. */
export interface AttentionEvent {
	taskId: string;
	kind: "completed" | "failed" | "needs_input";
	title: string;
	body: string;
}

const kinds: Partial<Record<TaskStatus, AttentionEvent["kind"]>> = {
	completed: "completed",
	failed: "failed",
	needs_input: "needs_input",
};

/**
 * Tracks each task's last status and input request so that only transitions
 * produce events: a task that is already finished when Desktop starts, or a
 * state broadcast that repeats, never notifies again.
 */
export class AttentionTracker {
	private seen = new Map<string, string>();
	private primed = false;
	/** Tasks that finished or asked something since the user last looked. */
	readonly pending = new Set<string>();

	update(tasks: Task[]): AttentionEvent[] {
		const events: AttentionEvent[] = [];
		const present = new Set<string>();
		for (const task of tasks) {
			present.add(task.id);
			const key = `${task.status}:${task.input?.id ?? ""}`;
			const previous = this.seen.get(task.id);
			this.seen.set(task.id, key);
			const kind = kinds[task.status];
			if (!kind) {
				this.pending.delete(task.id);
				continue;
			}
			if (!this.primed || previous === key) continue;
			this.pending.add(task.id);
			events.push({
				taskId: task.id,
				kind,
				title:
					kind === "completed"
						? "Task finished"
						: kind === "failed"
							? "Task failed"
							: task.input?.kind === "approval"
								? "Permission needed"
								: "Question for you",
				body: summary(task),
			});
		}
		for (const id of this.seen.keys())
			if (!present.has(id)) {
				this.seen.delete(id);
				this.pending.delete(id);
			}
		this.primed = true;
		return events;
	}

	/** The user is looking at Desktop again; finished tasks no longer count. */
	acknowledge() {
		for (const id of this.pending)
			if (this.seen.get(id)?.startsWith("needs_input:") !== true)
				this.pending.delete(id);
	}

	/** Badge count: unacknowledged finished tasks plus every open question. */
	count() {
		let total = this.pending.size;
		for (const [id, key] of this.seen)
			if (key.startsWith("needs_input:") && !this.pending.has(id)) total++;
		return total;
	}
}

function summary(task: Task) {
	const name = task.title || "Untitled chat";
	const detail =
		task.status === "needs_input"
			? task.input?.text
			: task.status === "failed"
				? task.error
				: undefined;
	const text = detail ? `${name}: ${detail}` : name;
	return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}
