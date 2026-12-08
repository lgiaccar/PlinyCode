import { expect, test } from "bun:test";
import type { ApiHandler } from "@plinycode/llms";
import type { Task } from "../src/contracts";
import { DesktopNextPrompt } from "../src/next-prompt";

test("automatic suggestions require a completed reply and manual suggestions use the current turn", async () => {
	const requests: unknown[][] = [];
	const service = new DesktopNextPrompt(
		async () =>
			({
				createMessage: async function* (...args: unknown[]) {
					requests.push(args);
					yield { type: "text", text: '["Add regression tests."]' };
				},
			}) as ApiHandler,
	);
	const task = {
		id: "chat",
		status: "completed",
		messages: [
			{ id: "user", role: "user", text: "Fix parsing" },
			{ id: "answer", role: "assistant", text: "Fixed parsing. Tests remain." },
			{ id: "tool", role: "activity", text: "tool output excluded" },
		],
	} as Task;
	for (const status of [
		"running",
		"failed",
		"cancelled",
		"needs_input",
	] as const)
		expect(await service.suggest({ ...task, status }, "answer", "key")).toEqual(
			{ status: "error", prompts: [] },
		);
	expect(await service.suggest(task, "old", "key")).toEqual({
		status: "error",
		prompts: [],
	});
	expect(requests).toHaveLength(0);
	expect(await service.suggest(task, "answer", "key")).toEqual({
		status: "ready",
		prompts: ["Add regression tests."],
	});
	await service.suggest(task, "answer", "key");
	expect(requests).toHaveLength(1);
	await service.suggest(task, "answer", "key", true);
	expect(requests).toHaveLength(2);
	expect(requests[0]).toHaveLength(2);
	expect(JSON.stringify(requests)).not.toContain("tool output excluded");
	expect(JSON.stringify(requests)).toContain("Fix parsing");
	task.messages.push(
		{ id: "follow-up", role: "user", text: "Check the tests", at: 1 },
		{ id: "thinking", role: "thinking", text: "Reading tests", at: 2 },
	);
	expect(await service.suggest(task, "answer", "key")).toEqual({
		status: "error",
		prompts: [],
	});
	task.messages.push({
		id: "follow-up-answer",
		role: "assistant",
		text: "The tests pass.",
		at: 3,
	});
	expect(await service.suggest(task, "follow-up-answer", "key")).toEqual({
		status: "ready",
		prompts: ["Add regression tests."],
	});
	expect(requests).toHaveLength(3);
	expect(JSON.stringify(requests)).not.toContain("Reading tests");

	for (const status of [
		"running",
		"failed",
		"cancelled",
		"needs_input",
		"interrupted",
	] as const) {
		const unfinished = { ...task, status };
		expect(await service.suggest(unfinished, "answer", "key", true)).toEqual({
			status: "error",
			prompts: [],
		});
		expect(
			(await service.suggest(unfinished, "follow-up", "key", true)).status,
		).toBe("ready");
	}
	const fresh = { ...task, status: "idle" as const, messages: [] };
	expect((await service.suggest(fresh, fresh.id, "key")).status).toBe("error");
	expect((await service.suggest(fresh, fresh.id, "key", true)).status).toBe(
		"ready",
	);
	expect(requests.at(-1)?.[0]).toContain("new chat");
});
