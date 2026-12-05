import { expect, test } from "bun:test";
import {
	applyDisplayChange,
	copyRange,
	isLongPaste,
	pasteText,
	plainDraft,
	replaceRange,
	visibleBlocks,
	wordCount,
} from "../src/compact-paste";

const pasted = "word\t".repeat(350);

test("a long paste shows a word count while the full text stays in the draft", () => {
	const edit = pasteText(plainDraft("before replace after"), 0, pasted, 7, 14);
	expect(edit).toBeDefined();
	if (!edit) return;
	expect(edit.draft.display).toBe("before [Pasted text #1: 350 words] after");
	expect(edit.draft.full).toBe(`before ${pasted} after`);
	expect(edit.cursor).toBe("before [Pasted text #1: 350 words]".length);
	const typed = applyDisplayChange(edit.draft, `${edit.draft.display}!`);
	expect(typed.draft.full).toBe(`before ${pasted} after!`);
});

test("short text is pasted normally", () => {
	expect(pasteText(plainDraft(""), 0, "short", 0, 0)).toBeUndefined();
	expect(isLongPaste("a".repeat(2000))).toBe(true);
	expect(isLongPaste("line\n".repeat(30))).toBe(true);
	expect(isLongPaste("x ".repeat(299))).toBe(false);
	expect(wordCount("uno dos　三")).toBe(3);
});

test("several pastes keep their order and numbering", () => {
	const first = pasteText(plainDraft(""), 0, pasted, 0, 0);
	if (!first) throw new Error("not compacted");
	const end = first.draft.display.length;
	const second = pasteText(
		first.draft,
		first.sequence,
		"second\n".repeat(40),
		end,
		end,
	);
	if (!second) throw new Error("not compacted");
	expect(visibleBlocks(second.draft).map((block) => block.label)).toEqual([
		"[Pasted text #1: 350 words]",
		"[Pasted text #2: 40 words]",
	]);
	expect(second.draft.full).toBe(pasted + "second\n".repeat(40));
});

test("an edit or selection touching a placeholder covers all of it", () => {
	const edit = pasteText(plainDraft("a "), 0, pasted, 2, 2);
	if (!edit) throw new Error("not compacted");
	// Backspace on the last character of the label removes the whole paste.
	const deleted = applyDisplayChange(
		edit.draft,
		edit.draft.display.slice(0, -1),
	);
	expect(deleted.draft.display).toBe("a ");
	expect(deleted.draft.full).toBe("a ");
	expect(copyRange(edit.draft, 0, 4)).toBe(`a ${pasted}`);
	expect(replaceRange(edit.draft, 5, 6, "").draft.full).toBe("a ");
});

test("pasted text containing a placeholder-like label is never expanded twice", () => {
	const tricky = `${"x ".repeat(300)}[Pasted text #1: 305 words]`;
	const edit = pasteText(plainDraft(""), 0, tricky, 0, 0);
	if (!edit) throw new Error("not compacted");
	expect(edit.draft.display).toBe("[Pasted text #2: 305 words]");
	expect(edit.draft.full).toBe(tricky);
});
