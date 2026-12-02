import type { AgentMessage } from "@plinycode/shared";

export function replyText(message: AgentMessage): string {
	return message.content
		.filter(
			(part): part is { type: "text"; text: string } => part.type === "text",
		)
		.map((part) => part.text)
		.join("")
		.trim();
}

/**
 * Whether a user message was put there by the runtime or the host rather than
 * typed: guard reminders, hook context, compaction summaries, loop notices.
 * Such messages must not be read as the user's request, by the guard, the
 * router's keyword routes or the classifier's digest.
 */
export function isRuntimeInjectedMessage(message: AgentMessage): boolean {
	if (message.role !== "user") {
		return false;
	}
	const metadata = (message.metadata ?? {}) as Record<string, unknown>;
	if (metadata.displayRole === "system" || metadata.userRunSpan === 0) {
		return true;
	}
	if (
		typeof metadata.kind === "string" &&
		metadata.kind.startsWith("compaction")
	) {
		return true;
	}
	const text = replyText(message).trimStart();
	return (
		text.startsWith("[SYSTEM]") ||
		text.startsWith("<hook_context") ||
		text.startsWith("<SYSTEM_NOTICE>")
	);
}

/**
 * Strip the `<user_input mode="…">` wrapper the host puts around prompts, and
 * the `<mode_notice>` and `<editor_state>` elements it adds for the model.
 */
export function unwrapUserInput(text: string): string {
	return text
		.replace(/<mode_notice>[\s\S]*?<\/mode_notice>/g, "")
		.replace(/<agent_notice>[\s\S]*?<\/agent_notice>/g, "")
		.replace(/<editor_state>[\s\S]*?<\/editor_state>/g, "")
		.replace(/^\s*<user_input[^>]*>/, "")
		.replace(/<\/user_input>\s*$/, "")
		.trim();
}

/**
 * The latest thing the user actually asked for: the last user message that is
 * neither a tool result nor a runtime-injected reminder or hook context.
 */
export function latestUserRequest(
	messages: readonly AgentMessage[] | undefined,
): string {
	if (!messages) {
		return "";
	}
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (
			!message ||
			message.role !== "user" ||
			isRuntimeInjectedMessage(message)
		) {
			continue;
		}
		if (message.content.some((part) => part.type === "tool-result")) {
			continue;
		}
		const text = unwrapUserInput(replyText(message));
		if (text) {
			return text;
		}
	}
	return "";
}
