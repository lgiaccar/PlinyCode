import { type ApiHandler, createHandlerAsync } from "@plinycode/llms";
import {
	type NextPromptResult,
	NextPromptSuggestions,
} from "@plinycode/shared";
import { nextPromptTurn, type Task } from "./contracts";
import { IMPROVE_MODEL } from "./prompt-improver";

const suggestionTimeoutMs = 20_000;

export class DesktopNextPrompt {
	private suggestions = new NextPromptSuggestions();
	constructor(private create: typeof createHandlerAsync = createHandlerAsync) {}
	close() {
		this.suggestions.close();
	}
	async suggest(
		task: Task,
		messageId: string,
		apiKey: string,
		force = false,
	): Promise<NextPromptResult> {
		const turn = nextPromptTurn(task);
		if (turn.id !== messageId || (!turn.completed && !force) || !apiKey)
			return { status: "error", prompts: [] };
		const turns = task.messages
			.filter(
				(message) => message.role === "user" || message.role === "assistant",
			)
			.map((message) => ({
				role: message.role as "user" | "assistant",
				text: message.text,
			}));
		return this.suggestions.suggest(
			`${task.id}:${messageId}`,
			turns,
			async (system, user, signal) => {
				let handler: ApiHandler | undefined;
				const abort = () => handler?.abort?.();
				signal.addEventListener("abort", abort, { once: true });
				try {
					handler = await this.create({
						providerId: "pliny",
						modelId: IMPROVE_MODEL,
						apiKey,
						abortSignal: signal,
						timeoutMs: suggestionTimeoutMs,
						maxOutputTokens: 512,
						thinking: false,
					});
					if (signal.aborted) return "";
					handler.setAbortSignal?.(signal);
					let text = "";
					for await (const chunk of handler.createMessage(system, [
						{ role: "user", content: user },
					])) {
						if (signal.aborted) return "";
						if (chunk.type === "text") text += chunk.text;
						if (
							text.length > 2000 ||
							(chunk.type === "done" &&
								(!chunk.success || chunk.incompleteReason))
						)
							return "";
					}
					return text;
				} finally {
					signal.removeEventListener("abort", abort);
					handler?.abort?.();
				}
			},
			{ force, timeoutMs: suggestionTimeoutMs, completedTurn: turn.completed },
		);
	}
}
