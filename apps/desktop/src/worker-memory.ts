import { isUserRunMessage } from "@plinycode/core";
import {
	DEFAULT_MEMORY_TUNING,
	MemoryStore,
	memoryBudgetTokens,
	selectMemories,
} from "@plinycode/core/memory";
import type { AgentMessage } from "@plinycode/shared";
import { redactArtifactText } from "@plinycode/shared/node";
import {
	type DesktopMemorySnapshot,
	readDesktopMemorySnapshot,
	writeDesktopMemorySnapshot,
} from "./memory-snapshot";

const instructions =
	"These are notes saved from earlier conversations. Current user instructions and applicable project rules take precedence.";

/** Workers live for one turn. Keep the selected text with the engine session,
 * outside its transcript, so resuming a chat reuses the same model context.
 */
export async function prepareDesktopMemory(options: {
	root?: string;
	enabled?: boolean;
	cwd: string;
	directory: string;
	sessionId: string;
	query: string;
	contextWindow?: number;
}): Promise<DesktopMemorySnapshot | undefined> {
	const { root, enabled, directory, sessionId, cwd, query } = options;
	if (!root || enabled === false) return;
	const budget = memoryBudgetTokens("auto", options.contextWindow ?? 32_000);
	const saved = await readDesktopMemorySnapshot(
		directory,
		sessionId,
		root,
		cwd,
	);
	if (saved?.budget === budget) return saved;

	const store = new MemoryStore({ rootDir: root });
	const [contents, usage] = await Promise.all([
		store.read(cwd),
		store.usage(cwd),
	]);
	const selected = selectMemories(
		{
			...contents,
			repoText: redactArtifactText(contents.repoText),
			groupText: redactArtifactText(contents.groupText ?? ""),
			userText: redactArtifactText(contents.userText),
		},
		budget,
		query,
		usage,
		DEFAULT_MEMORY_TUNING.userShare,
		instructions,
	);
	const snapshot = {
		budget,
		text: selected.loaded.length ? selected.text : "",
		relevant: selected.relevant,
	};
	await writeDesktopMemorySnapshot(directory, sessionId, root, cwd, snapshot);
	return snapshot;
}

/** Project notes into the provider request without changing saved messages. */
export function withRelevantMemory(
	messages: readonly AgentMessage[],
	relevant: string,
) {
	const first = messages.findIndex(isUserRunMessage);
	if (!relevant || first < 0) return;
	const message = messages[first];
	if (
		message.content.some(
			(part) => part.type === "text" && part.text === relevant,
		)
	)
		return;
	const next = [...messages];
	next[first] = {
		...message,
		content: [...message.content, { type: "text", text: relevant }],
	};
	return next;
}
