import type { MemoryEntry, MemoryScope } from "@plinycode/shared";
import { z } from "zod";

const target = {
	id: z.string().uuid().optional(),
};
const text = z.string().trim().min(1).max(600);
const entryId = z.string().regex(/^(user|repo|group):[0-9a-f]{16}$/);

export const memoryActions = [
	z.object({ type: z.literal("listMemory"), ...target }),
	z.object({
		type: z.literal("saveMemory"),
		...target,
		scope: z.enum(["user", "repo", "group"]),
		text,
	}),
	z.object({
		type: z.literal("editMemory"),
		...target,
		entryId,
		text,
		expectedText: text,
	}),
	z.object({
		type: z.literal("removeMemory"),
		...target,
		entryId,
		expectedText: text,
	}),
] as const;

export type MemoryAction = z.infer<(typeof memoryActions)[number]>;

export interface DesktopMemory {
	entries: Pick<MemoryEntry, "id" | "text" | "scope">[];
	scopes: MemoryScope[];
	captured?: { text: string; relevant: string; budget: number };
	/** Where a save landed, including matches already present in another scope. */
	scope?: MemoryScope;
}
