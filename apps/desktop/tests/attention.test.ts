import { expect, test } from "bun:test";
import { AttentionTracker } from "../src/attention";
import type { Task, TaskStatus } from "../src/contracts";

function task(id: string, status: TaskStatus, extra: Partial<Task> = {}) {
	return { id, title: `Chat ${id}`, status, ...extra } as Task;
}

test("tasks already finished at startup do not notify; later transitions do, once", () => {
	const tracker = new AttentionTracker();
	expect(
		tracker.update([task("a", "completed"), task("b", "running")]),
	).toEqual([]);
	expect(tracker.count()).toBe(0);
	const events = tracker.update([
		task("a", "completed"),
		task("b", "completed"),
	]);
	expect(events).toEqual([
		{ taskId: "b", kind: "completed", title: "Task finished", body: "Chat b" },
	]);
	// Repeated broadcasts of the same state stay quiet.
	expect(
		tracker.update([task("a", "completed"), task("b", "completed")]),
	).toEqual([]);
	expect(tracker.count()).toBe(1);
	tracker.acknowledge();
	expect(tracker.count()).toBe(0);
});

test("questions and approvals notify per request and stay counted until answered", () => {
	const tracker = new AttentionTracker();
	tracker.update([task("a", "running")]);
	const ask = (id: string, kind: "approval" | "question") =>
		task("a", "needs_input", {
			input: { id, kind, text: "Run bun test?" },
		} as Partial<Task>);
	expect(tracker.update([ask("1", "approval")])[0]).toMatchObject({
		kind: "needs_input",
		title: "Permission needed",
		body: "Chat a: Run bun test?",
	});
	tracker.acknowledge();
	expect(tracker.count()).toBe(1);
	expect(tracker.update([ask("2", "question")])[0].title).toBe(
		"Question for you",
	);
	tracker.update([task("a", "running")]);
	expect(tracker.count()).toBe(0);
});

test("failures include the error, long text is shortened, removed tasks are forgotten", () => {
	const tracker = new AttentionTracker();
	tracker.update([task("a", "running")]);
	const [event] = tracker.update([
		task("a", "failed", { error: "x".repeat(400) }),
	]);
	expect(event.title).toBe("Task failed");
	expect(event.body.length).toBe(178);
	expect(event.body.endsWith("…")).toBe(true);
	tracker.update([]);
	expect(tracker.count()).toBe(0);
});
