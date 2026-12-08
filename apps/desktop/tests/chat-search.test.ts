import { expect, test } from "bun:test";
import {
	adjacentChat,
	findInText,
	searchChats,
	sidebarOrder,
} from "../src/chat-search";
import type { State, Task } from "../src/contracts";

function chat(
	id: string,
	projectId: string,
	title: string,
	texts: [Task["messages"][number]["role"], string][] = [],
) {
	return {
		id,
		projectId,
		title,
		messages: texts.map(([role, text], index) => ({
			id: `${id}-${index}`,
			role,
			text,
			at: index,
		})),
	} as Task;
}

const tasks = [
	chat("a", "p1", "Fix login redirect"),
	chat("b", "p1", "Release notes", [
		["user", "Draft the notes for Desktop"],
		[
			"assistant",
			"The installer now verifies the SHA-512 of every download before it runs.",
		],
		["activity", "ran grep installer"],
	]),
	chat("c", "p2", "Archived idea", [["thinking", "installer plan"]]),
];

test("search needs every word, ignores case and tool activity, and shows where it matched", () => {
	expect([...searchChats(tasks, "LOGIN").keys()]).toEqual(["a"]);
	expect(searchChats(tasks, "login").get("a")).toEqual({});
	const found = searchChats(tasks, "installer sha-512");
	expect([...found.keys()]).toEqual(["b"]);
	expect(found.get("b")?.snippet).toBe(
		"The installer now verifies the SHA-512 of every download before…",
	);
	expect([...searchChats(tasks, "grep").keys()]).toEqual([]);
	expect([...searchChats(tasks, "installer plan").keys()]).toEqual(["c"]);
	expect(searchChats(tasks, "   ").size).toBe(0);
});

test("chat navigation follows the sidebar order and wraps", () => {
	const state = {
		projects: [{ id: "p2", archived: true }, { id: "p1" }],
		tasks,
	} as unknown as State;
	expect(sidebarOrder(state).map((task) => task.id)).toEqual(["a", "b", "c"]);
	expect(adjacentChat(state, "a", 1)?.id).toBe("b");
	expect(adjacentChat(state, "c", 1)?.id).toBe("a");
	expect(adjacentChat(state, "a", -1)?.id).toBe("c");
	expect(adjacentChat(state, undefined, -1)?.id).toBe("c");
	expect(
		adjacentChat({ projects: [], tasks: [] } as unknown as State, "a", 1),
	).toBeUndefined();
});

test("find lists every occurrence in each text node, case-insensitively", () => {
	const nodes = [{ data: "Bun test passed. bun TEST again" }, { data: "no" }];
	expect(findInText(nodes, "bun test")).toEqual([
		{ node: nodes[0], start: 0, end: 8 },
		{ node: nodes[0], start: 17, end: 25 },
	]);
	expect(findInText(nodes, "aa")).toEqual([]);
	expect(findInText([{ data: "aaaa" }], "aa")).toHaveLength(2);
	expect(findInText(nodes, "")).toEqual([]);
});

test("find returns original DOM offsets for literal text after Unicode characters", () => {
	const node = { data: "İstanbul 🌍 [Done.]" };
	const matches = findInText([node], "[done.]");
	expect(matches).toEqual([
		{ node, start: node.data.indexOf("["), end: node.data.length },
	]);
});
