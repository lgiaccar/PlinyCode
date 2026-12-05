/**
 * Long pasted text is shown as a one-line placeholder in the composer; the
 * complete text stays in the draft and is what gets sent. Mirrors the VS Code
 * extension's composer (`useCompactPaste`), without importing it.
 */

export interface PasteBlock {
	label: string;
	text: string;
}

/** `full` is the real draft; `display` is what the textarea shows. */
export interface CompactDraft {
	full: string;
	display: string;
	blocks: PasteBlock[];
}

export interface CompactEdit {
	draft: CompactDraft;
	cursor: number;
}

export function wordCount(text: string): number {
	return text.match(/\S+/gu)?.length ?? 0;
}

/** Display limits only: the complete prompt is always retained and sent. */
export function isLongPaste(text: string): boolean {
	return (
		text.length >= 2000 ||
		wordCount(text) >= 300 ||
		text.split("\n").length >= 30
	);
}

export function plainDraft(full: string): CompactDraft {
	return { full, display: full, blocks: [] };
}

export function visibleBlocks(draft: CompactDraft): PasteBlock[] {
	return draft.blocks.filter((block) => draft.display.includes(block.label));
}

/** One pass, so pasted text that contains another label is never expanded. */
export function expandDisplay(display: string, blocks: PasteBlock[]): string {
	const retained = blocks.filter((block) => display.includes(block.label));
	let expanded = "";
	let offset = 0;
	while (offset < display.length) {
		const next = retained
			.map((block) => ({ block, index: display.indexOf(block.label, offset) }))
			.filter(({ index }) => index >= 0)
			.sort((a, b) => a.index - b.index)[0];
		if (!next) {
			expanded += display.slice(offset);
			break;
		}
		expanded += display.slice(offset, next.index) + next.block.text;
		offset = next.index + next.block.label.length;
	}
	return expanded;
}

/** A selection or edit that touches a placeholder covers all of it. */
export function widenSelection(
	draft: CompactDraft,
	start: number,
	end: number,
): { start: number; end: number } {
	for (const block of draft.blocks) {
		const at = draft.display.indexOf(block.label);
		if (at >= 0 && start < at + block.label.length && end > at) {
			start = Math.min(start, at);
			end = Math.max(end, at + block.label.length);
		}
	}
	return { start, end };
}

export function replaceRange(
	draft: CompactDraft,
	start: number,
	end: number,
	text: string,
	blocks = draft.blocks,
): CompactEdit {
	const range = widenSelection(draft, start, end);
	const display =
		draft.display.slice(0, range.start) + text + draft.display.slice(range.end);
	// Removed blocks are kept so native undo can bring a placeholder back.
	return {
		draft: { full: expandDisplay(display, blocks), display, blocks },
		cursor: range.start + text.length,
	};
}

/** Applies a textarea change as one replacement of the part that differs. */
export function applyDisplayChange(
	draft: CompactDraft,
	value: string,
): CompactEdit {
	const old = draft.display;
	let start = 0;
	while (
		start < value.length &&
		start < old.length &&
		value[start] === old[start]
	)
		start++;
	let end = old.length;
	let newEnd = value.length;
	while (end > start && newEnd > start && old[end - 1] === value[newEnd - 1]) {
		end--;
		newEnd--;
	}
	return replaceRange(draft, start, end, value.slice(start, newEnd));
}

export function copyRange(
	draft: CompactDraft,
	start: number,
	end: number,
): string {
	const range = widenSelection(draft, start, end);
	return expandDisplay(
		draft.display.slice(range.start, range.end),
		draft.blocks,
	);
}

/** Returns undefined for short text, which the textarea pastes normally. */
export function pasteText(
	draft: CompactDraft,
	sequence: number,
	text: string,
	start: number,
	end: number,
): (CompactEdit & { sequence: number }) | undefined {
	if (!isLongPaste(text)) return undefined;
	let id = sequence;
	let label: string;
	do {
		id++;
		label = `[Pasted text #${id}: ${wordCount(text).toLocaleString("en-US")} words]`;
	} while (draft.display.includes(label) || text.includes(label));
	return {
		...replaceRange(draft, start, end, label, [
			...draft.blocks,
			{ label, text },
		]),
		sequence: id,
	};
}
