import { expect, test } from "bun:test";
import { maxDraftFiles } from "../src/contracts";
import { DraftBook, draftPrompt, splitDraftPrompt } from "../src/drafts";

test("chat drafts are independent and a delayed send cannot clear a newer edit", () => {
	const drafts = new DraftBook();
	drafts.set("first", "original");
	const sent = drafts.get("first");
	expect(drafts.get("second").text).toBe("");
	drafts.set("second", "other chat");
	drafts.set("first", "new edit");
	expect(drafts.clearIfUnchanged("first", sent.revision)).toBe(false);
	expect(drafts.get("first").text).toBe("new edit");
	expect(drafts.get("second").text).toBe("other chat");
	expect(drafts.clearIfUnchanged("first", drafts.get("first").revision)).toBe(
		true,
	);
	expect(drafts.get("second").text).toBe("other chat");
});

test("history and held messages restore editable text and file references together", () => {
	const draft = {
		text: "Review\nthis path",
		files: ["D:\\Space folder\\a.txt", "/tmp/b#2"],
	};
	const serialized = draftPrompt(draft);
	expect(splitDraftPrompt(serialized)).toEqual(draft);
	expect(splitDraftPrompt(draftPrompt({ ...draft, text: "" }).trim())).toEqual({
		...draft,
		text: "",
	});
	const book = new DraftBook();
	book.restorePrompt("first", serialized);
	expect(book.get("first")).toMatchObject(draft);
	const before = book.get("first");
	expect(
		book.setFiles("first", () =>
			Array.from({ length: maxDraftFiles + 1 }, (_, i) => `/tmp/${i}`),
		),
	).toBe(false);
	expect(
		book.setFiles("first", () =>
			Array.from({ length: 10 }, (_, i) => `${i}${"a".repeat(22000)}`),
		),
	).toBe(false);
	expect(book.get("first")).toEqual(before);
	book.restorePrompt("first", "another prompt");
	expect(book.get("first").files).toBeUndefined();
	const malformed = serialized.replace("]", "] and more text");
	expect(splitDraftPrompt(malformed)).toEqual({ text: malformed });
});

test("editing away and back invalidates a pending send; delayed attachments append to the latest draft", () => {
	const drafts = new DraftBook();
	drafts.set("first", "same");
	const sent = drafts.get("first");
	drafts.set("first", "different");
	drafts.set("first", "same");
	expect(drafts.clearIfUnchanged("first", sent.revision)).toBe(false);
	drafts.setFiles("first", () => ["folder/a.txt", "folder/a.txt"]);
	const attached = drafts.get("first");
	drafts.set("first", "improved text");
	expect(drafts.get("first").files).toEqual(["folder/a.txt"]);
	expect(draftPrompt(drafts.get("first"))).toContain('"folder/a.txt"');
	drafts.setFiles("first", () => []);
	expect(drafts.clearIfUnchanged("first", attached.revision)).toBe(false);
	expect(draftPrompt(drafts.get("first"))).toBe("improved text");
	drafts.hydrate({ old: { text: "legacy", revision: 3 } });
	expect(draftPrompt(drafts.get("old"))).toBe("legacy");
	drafts.setFiles("old", () => ["folder/b.txt"]);
	expect(drafts.clearIfUnchanged("old", 4)).toBe(true);
	expect(draftPrompt(drafts.get("old"))).toBe("");
});
