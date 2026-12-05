import { expect, test } from "bun:test";
import {
	activitySummary,
	groupChatActivity,
	toolFailure,
} from "../src/chat-activity";

test("a failed file in a batch surfaces without exposing successful file contents", () => {
	expect(
		toolFailure({ error: "Access denied" }, '{"error":"Access denied"}'),
	).toBe("Access denied");
	expect(
		toolFailure([
			{ success: true, result: "file contents" },
			{ success: false, error: "File missing" },
		]),
	).toBe("File missing");
	expect(
		toolFailure({ success: true, result: { success: false } }),
	).toBeUndefined();
});

import type { Message } from "../src/contracts";

test("routine steps fold in order while failures, notices and conversation boundaries stay visible", () => {
	const entry = (
		role: Message["role"],
		text: string,
		activityKind?: Message["activityKind"],
	): Message => ({
		id: text,
		at: 1,
		role,
		text,
		activityKind,
	});
	const messages = [
		entry("activity", "auto-free → model"),
		entry("activity", "Tool: read_files"),
		entry("thinking", "Considering the result"),
		entry("activity", "Tool: apply_patch", "tool"),
		entry("activity", "Edit failed", "error"),
		entry("activity", "Steering received by the agent."),
		entry("assistant", "Fixed."),
		entry("activity", "Tool: run_commands"),
		entry("activity", "Tool: run_commands"),
	];
	const rows = groupChatActivity(messages, true);
	expect(
		rows.map((row) =>
			"entries" in row ? activitySummary(row.counts) : row.text,
		),
	).toEqual([
		"1 model route · 1 read request · 1 edit request",
		"Edit failed",
		"Steering received by the agent.",
		"Fixed.",
		"2 command requests",
	]);
	const first = rows[0];
	expect("entries" in first && first.entries).toEqual([
		messages[0],
		messages[1],
		messages[3],
	]);
	expect(groupChatActivity(messages, false)[1]).toBe(messages[2]);
});
