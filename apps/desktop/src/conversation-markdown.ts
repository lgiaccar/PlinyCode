import { redact } from "@plinycode/shared/node";
import type { Task } from "./contracts";

/** Export the visible exchange in its original order, including tool activity. */
export function conversationMarkdown(task: Task, secrets: string[]): string {
	const sections = [`# ${task.title.replace(/[\r\n\u2028\u2029]+/gu, " ")}`];
	const headings = {
		user: "You",
		assistant: "PlinyCode",
		activity: "Activity",
	};
	for (const { role, text } of task.messages) {
		if (role === "thinking" || !text) continue;
		sections.push(`## ${headings[role]}\n\n${text}`);
	}
	if (task.error) sections.push(`## Error\n\n${task.error}`);
	return redact(`${sections.join("\n\n")}\n`, secrets);
}
