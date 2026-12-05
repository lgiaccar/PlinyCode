import type { Message } from "./contracts";

type ActivityGroup = { entries: Message[]; counts: Map<string, number> };

/** Some tools resolve a batch with per-operation failures instead of throwing. */
export function toolFailure(
	output: unknown,
	error?: string,
): string | undefined {
	if (error) {
		if (
			output &&
			typeof output === "object" &&
			"error" in output &&
			typeof output.error === "string"
		)
			return output.error || error;
		return error;
	}
	const failures: string[] = [];
	const results: unknown[] = Array.isArray(output) ? output : [output];
	for (const result of results) {
		if (!result || typeof result !== "object") continue;
		if (
			("success" in result && result.success === false) ||
			("isError" in result && result.isError === true)
		) {
			failures.push(
				"error" in result && typeof result.error === "string" && result.error
					? result.error
					: "The tool reported a failure.",
			);
		}
	}
	if (failures.length > 1)
		return `${failures[0]} (${failures.length} failed operations)`;
	return failures[0];
}

function activityLabel(message: Message): string | undefined {
	if (message.role !== "activity" || message.activityKind === "error") return;
	// Older chats saved only the display text. Leave unrecognized notices visible.
	if (
		message.activityKind === "route" ||
		/^auto-(free(-fast|-smart)?|paid-balanced) → \S+$/u.test(message.text)
	)
		return "model route";
	const tool = /^Tool: ([\w.-]+)$/u.exec(message.text)?.[1];
	if (!tool && message.activityKind !== "tool") return;
	switch (tool) {
		case "read_files":
		case "read_file":
			return "read request";
		case "editor":
		case "apply_patch":
			return "edit request";
		case "find_files":
		case "search_codebase":
			return "search";
		case "run_commands":
			return "command request";
		default:
			return "tool call";
	}
}

/** Preserve transcript order and keep questions, failures and unfamiliar activity in view. */
export function groupChatActivity(messages: Message[], hideThinking: boolean) {
	const rows: (Message | ActivityGroup)[] = [];
	let group: ActivityGroup | undefined;
	for (const message of messages) {
		if (hideThinking && message.role === "thinking") continue;
		const label = activityLabel(message);
		if (!label) {
			rows.push(message);
			group = undefined;
			continue;
		}
		if (!group) {
			group = { entries: [], counts: new Map() };
			rows.push(group);
		}
		group.entries.push(message);
		group.counts.set(label, (group.counts.get(label) ?? 0) + 1);
	}
	return rows;
}

export function activitySummary(counts: Map<string, number>) {
	return Array.from(counts, ([label, count]) => {
		const plural = label === "search" ? "searches" : `${label}s`;
		return `${count} ${count === 1 ? label : plural}`;
	}).join(" · ");
}
