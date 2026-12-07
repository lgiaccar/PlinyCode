import { expect, test } from "bun:test";
import type { Task } from "../src/contracts";
import { TaskTranscript } from "../src/task-transcript";

const redact = (text: string) => text.replaceAll("sk-secret", "[redacted]");
const task = () =>
	({
		id: "t1",
		projectId: "p1",
		title: "Chat",
		status: "running",
		messages: [],
		createdAt: 0,
		updatedAt: 0,
		worktree: false,
	}) as unknown as Task;

test("streamed text and thinking build one message each until a new one starts", () => {
	const chat = task();
	const transcript = new TaskTranscript(chat, redact);
	expect(transcript.apply({ type: "thinking", text: "Hmm" }, false)).toBe(
		"streamed",
	);
	transcript.apply({ type: "text", text: "Hel" }, false);
	transcript.apply({ type: "text", text: "lo" }, false);
	transcript.apply({ type: "text", text: "Next", start: true }, false);
	expect(chat.messages.map((item) => [item.role, item.text])).toEqual([
		["thinking", "Hmm"],
		["assistant", "Hello"],
		["assistant", "Next"],
	]);
});

test("done replaces the streamed reply with the redacted final text and clears input", () => {
	const chat = task();
	const transcript = new TaskTranscript(chat, redact);
	transcript.apply({ type: "text", text: "partial" }, false);
	expect(
		transcript.apply(
			{ type: "input", id: "i1", kind: "question", text: "Key sk-secret?" },
			false,
		),
	).toBe("changed");
	expect(chat.status).toBe("needs_input");
	expect(chat.input?.text).toBe("Key [redacted]?");
	expect(
		transcript.apply(
			{
				type: "done",
				text: "final sk-secret",
				status: "failed",
				error: "bad sk-secret",
			},
			false,
		),
	).toBe("changed");
	expect(chat.messages.map((item) => item.text)).toEqual(["final [redacted]"]);
	expect(chat.error).toBe("bad [redacted]");
	expect(chat.input).toBeUndefined();
});

test("questions from a stopped run are ignored", () => {
	const chat = task();
	const transcript = new TaskTranscript(chat, redact);
	expect(
		transcript.apply(
			{ type: "input", id: "i1", kind: "question", text: "?" },
			true,
		),
	).toBeUndefined();
	expect(chat.input).toBeUndefined();
	expect(chat.status).toBe("running");
});

test("after steering, a new reply starts and done keeps the streamed text", () => {
	const chat = task();
	chat.pendingMessages = [
		{ id: "m1", text: "use sk-secret", delivery: "steer", status: "sending" },
	];
	const transcript = new TaskTranscript(chat, redact);
	transcript.apply({ type: "text", text: "before" }, false);
	transcript.steeringReceived(chat.pendingMessages[0]);
	transcript.apply({ type: "text", text: "after" }, false);
	transcript.apply(
		{ type: "done", text: "summary", status: "completed" },
		false,
	);
	expect(chat.pendingMessages).toEqual([]);
	expect(chat.messages.map((item) => [item.role, item.text])).toEqual([
		["assistant", "before"],
		["user", "use [redacted]"],
		["activity", "Steering received by the agent."],
		["assistant", "after"],
	]);
	expect(chat.messages[1].id).toBe("m1");
});

test("sub-agent output is appended or replaced, redacted and capped", () => {
	const chat = task();
	const transcript = new TaskTranscript(chat, redact);
	transcript.apply({ type: "subagent", id: "a", text: "one " }, false);
	transcript.apply(
		{ type: "subagent", id: "a", text: "sk-secret", tool: "grep" },
		false,
	);
	expect(chat.subagents?.[0]).toMatchObject({
		status: "running",
		text: "one [redacted]",
		tool: "grep",
	});
	transcript.apply(
		{
			type: "subagent",
			id: "a",
			text: "x".repeat(100_010),
			replace: true,
			status: "completed",
		},
		false,
	);
	expect(chat.subagents?.[0].text).toHaveLength(100_000);
	expect(chat.subagents?.[0].status).toBe("completed");
	expect(transcript.apply({ type: "ready" }, false)).toBeUndefined();
});
