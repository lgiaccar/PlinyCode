import type { State, Task } from "./contracts";

export interface ChatMatch {
	/** Where the first search word appears in the conversation, if not only in the title. */
	snippet?: string;
}

function words(query: string) {
	return query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
}

/**
 * Chats whose title and conversation together contain every word of the
 * query (case-insensitive). Activity rows are skipped: they are tool noise.
 */
export function searchChats(tasks: Task[], query: string) {
	const terms = words(query);
	const matches = new Map<string, ChatMatch>();
	if (!terms.length) return matches;
	for (const task of tasks) {
		const texts = task.messages
			.filter((message) => message.role !== "activity")
			.map((message) => message.text);
		const haystack = [task.title, ...texts].join("\n").toLocaleLowerCase();
		if (!terms.every((term) => haystack.includes(term))) continue;
		if (task.title.toLocaleLowerCase().includes(terms[0])) {
			matches.set(task.id, {});
			continue;
		}
		const text = texts.find((item) =>
			item.toLocaleLowerCase().includes(terms[0]),
		);
		matches.set(task.id, { snippet: text && snippet(text, terms[0]) });
	}
	return matches;
}

function snippet(text: string, term: string) {
	const at = text.toLocaleLowerCase().indexOf(term);
	const start = Math.max(0, at - 30);
	const end = Math.min(text.length, at + term.length + 50);
	return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/gu, " ").trim()}${end < text.length ? "…" : ""}`;
}

/** Chats in the order the sidebar lists them: active projects, then archived. */
export function sidebarOrder(state: State) {
	const order: Task[] = [];
	for (const archived of [false, true])
		for (const project of state.projects.filter(
			(item) => !!item.archived === archived,
		))
			order.push(
				...state.tasks.filter((task) => task.projectId === project.id),
			);
	return order;
}

/** The chat before or after the selected one, wrapping around. */
export function adjacentChat(
	state: State,
	selected: string | undefined,
	step: 1 | -1,
) {
	const order = sidebarOrder(state);
	if (!order.length) return undefined;
	const index = order.findIndex((task) => task.id === selected);
	if (index < 0) return order[step > 0 ? 0 : order.length - 1];
	return order[(index + step + order.length) % order.length];
}

export interface TextMatch<T> {
	node: T;
	start: number;
	end: number;
}

/**
 * Case-insensitive occurrences of `query` in a list of text nodes, for find
 * in chat. A match never spans two nodes, as in the browser's own find.
 */
export function findInText<T extends { data: string }>(
	nodes: T[],
	query: string,
) {
	const needle = query.toLocaleLowerCase();
	const found: TextMatch<T>[] = [];
	if (!needle) return found;
	for (const node of nodes) {
		const text = node.data.toLocaleLowerCase();
		for (
			let at = text.indexOf(needle);
			at >= 0;
			at = text.indexOf(needle, at + needle.length)
		)
			found.push({ node, start: at, end: at + needle.length });
	}
	return found;
}
