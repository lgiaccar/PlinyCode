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

test("editing repeated text respects the caret next to a paste", () => {
	const edit = pasteText(plainDraft("]"), 0, pasted, 0, 0);
	if (!edit) throw new Error("not compacted");
	const label = edit.draft.display.slice(0, -1);
	// Delete the closing bracket of the placeholder, leaving the literal bracket.
	const deleted = applyDisplayChange(edit.draft, label, label.length - 1);
	expect(deleted.draft.full).toBe("]");
	expect(deleted.cursor).toBe(0);
	const typed = applyDisplayChange(plainDraft("aaa"), "aaaa", 1);
	expect(typed.cursor).toBe(1);
});

test("hidden paste contents count toward the limit for typing and pasting", () => {
	const limit = 2_010;
	const content = "x".repeat(2_000);
	const edit = pasteText(plainDraft(""), 0, content, 0, 0, limit);
	if (!edit) throw new Error("not compacted");
	const end = edit.draft.display.length;
	const overflow = applyDisplayChange(
		edit.draft,
		edit.draft.display + "x".repeat(11),
		end + 11,
		limit,
	);
	expect(overflow.draft.full.length).toBeLessThanOrEqual(limit);
	const clipped = pasteText(edit.draft, 1, "y".repeat(2_500), end, end, limit);
	expect(clipped?.draft.full).toBe(content + "y".repeat(10));
	const replaced = pasteText(edit.draft, 1, "z".repeat(2_500), 2, 4, limit);
	expect(replaced?.draft.full).toBe("z".repeat(limit));
	const unicode = pasteText(
		edit.draft,
		1,
		`${"z".repeat(9)}🙂`,
		end,
		end,
		limit,
	);
	expect(unicode?.draft.full).toBe(content + "z".repeat(9));
});

test("oversized input can be shortened without allowing further growth", () => {
	const draft = plainDraft("0123456789");
	expect(applyDisplayChange(draft, "012345678", 9, 5).draft.full).toBe(
		"012345678",
	);
	expect(pasteText(draft, 0, "append", 10, 10, 5)?.draft.full).toBe(draft.full);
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
