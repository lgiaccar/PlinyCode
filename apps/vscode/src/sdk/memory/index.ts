import { SessionHistorySearchService } from "@plinycode/core"
import { ConversationMemorySnapshots, MemoryStore } from "@plinycode/core/memory"
import { getMemoryMaxTokens, getMemoryTuning, isConversationSearchEnabled } from "@/hosts/vscode/memory-settings"
import { Logger } from "@/shared/services/Logger"
import { ConversationSearch, type ConversationSource, MAX_INDEX_BYTES, MAX_INDEXED_SESSIONS } from "./conversation-search"
import type { MemoryInstallDeps } from "./install-memory"

export interface MemoryServices extends MemoryInstallDeps {
	store: MemoryStore
	snapshots: ConversationMemorySnapshots
	search: ConversationSearch
}

/** Wires the memory parts to the VS Code settings and the conversation history. */
export function createMemoryServices(source: ConversationSource): MemoryServices {
	const store = new MemoryStore({ getTuning: getMemoryTuning })
	const snapshots = new ConversationMemorySnapshots({
		getMaxTokens: getMemoryMaxTokens,
		getUserShare: () => getMemoryTuning().userShare,
		read: (cwd) => store.read(cwd),
		onReadError: (error) => Logger.debug("[Memory] Failed to read the memory files:", error),
	})
	return {
		store,
		snapshots,
		selection: snapshots,
		search: new ConversationSearch({
			source,
			createIndex: (host) =>
				new SessionHistorySearchService(host as unknown as ConstructorParameters<typeof SessionHistorySearchService>[0], {
					maxSessions: MAX_INDEXED_SESSIONS,
					maxDatabaseBytes: MAX_INDEX_BYTES,
				}),
		}),
		isMemoryEnabled: () => getMemoryMaxTokens() > 0,
		isSearchEnabled: isConversationSearchEnabled,
		getMaxTokens: getMemoryMaxTokens,
	}
}
