import { type SetStateAction, useEffect, useRef, useState } from "react";
import { type Message, maxDraftFiles } from "./contracts";
import { DraftBook } from "./drafts";

/** Revision checks also cover edit-away/edit-back, attachments, sending and chat changes. */
export function usePromptDraft(context: string | undefined) {
	const book = useRef(new DraftBook());
	const [, update] = useState(0);
	const { text: prompt, files = [] } = book.current.get(context);
	const [improving, setImproving] = useState(false);
	const [error, setError] = useState("");
	const [ready, setReady] = useState(false);
	useEffect(() => {
		void window.plinycode
			.invoke({ type: "loadDrafts" })
			.then((result) => {
				book.current.hydrate(result.drafts ?? {});
				setReady(true);
			})
			.catch(() =>
				setError("Could not load saved drafts. Reopen Desktop to retry."),
			);
	}, []);
	function persist() {
		if (!context) return;
		const saved = { ...book.current.get(context) };
		return window.plinycode.saveDraft(context, saved).then(
			() => true,
			() => {
				if (activeContext.current === context)
					setError(
						"Could not save your draft. Keep Desktop open and copy it before closing.",
					);
				return false;
			},
		);
	}
	const [original, setOriginal] = useState<string>();
	const epoch = useRef(0);
	const recalled = useRef<string>();
	const activeContext = useRef(context);
	if (activeContext.current !== context) {
		activeContext.current = context;
		epoch.current++;
		recalled.current = undefined;
	}
	function invalidate() {
		if (context === activeContext.current) {
			epoch.current++;
			recalled.current = undefined;
			setOriginal(undefined);
			setError("");
		}
	}
	function setPrompt(value: SetStateAction<string>) {
		invalidate();
		book.current.set(context, value);
		persist();
		update((value) => value + 1);
	}
	function setFiles(value: (files: string[]) => string[]) {
		if (!book.current.setFiles(context, value)) {
			if (activeContext.current === context)
				setError(
					`Select up to ${maxDraftFiles} files with at most 200,000 characters of file references.`,
				);
			return;
		}
		invalidate();
		persist();
		update((value) => value + 1);
	}
	function restorePrompt(value: string) {
		if (!book.current.restorePrompt(context, value)) return;
		invalidate();
		update((value) => value + 1);
		return persist();
	}
	function recall(messages: Message[], direction: -1 | 1) {
		if (!recalled.current && (prompt !== "" || files.length || direction > 0))
			return false;
		const prompts = messages.filter((message) => message.role === "user");
		const index = recalled.current
			? prompts.findIndex((message) => message.id === recalled.current)
			: prompts.length;
		if (index < 0 || !prompts.length) return false;
		const nextIndex = index + direction;
		if (nextIndex >= 0) {
			const next = prompts[nextIndex];
			restorePrompt(next?.text ?? "");
			recalled.current = next?.id;
		}
		return true;
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: A chat change invalidates undo and feedback even when the draft text is identical.
	useEffect(() => {
		setOriginal(undefined);
		setError("");
	}, [context]);
	useEffect(
		() => () => {
			epoch.current++;
		},
		[],
	);
	async function improve() {
		if (improving || !book.current.get(context).text.trim()) return;
		const before = { ...book.current.get(context), epoch: epoch.current };
		setImproving(true);
		setError("");
		try {
			const result = await window.plinycode.invoke({
				type: "improvePrompt",
				prompt: before.text,
			});
			if (before.epoch !== epoch.current) return;
			if (result.improvedPrompt?.text !== undefined) {
				setPrompt(result.improvedPrompt.text);
				setOriginal(before.text);
			} else
				setError(
					result.improvedPrompt?.error ??
						"Could not improve the prompt. Your draft was kept.",
				);
		} catch {
			if (before.epoch === epoch.current)
				setError("Could not improve the prompt. Your draft was kept.");
		} finally {
			setImproving(false);
		}
	}
	return {
		ready,
		prompt,
		setPrompt,
		files,
		setFiles,
		restorePrompt,
		recall,
		recalling: recalled.current !== undefined,
		improve,
		improving,
		error,
		invalidate,
		capture: () => book.current.get(context),
		clearIfUnchanged: (revision: number, keepFiles = false) => {
			if (book.current.clearIfUnchanged(context, revision, keepFiles)) {
				persist();
				invalidate();
				update((value) => value + 1);
			}
		},
		canUndo: original !== undefined,
		undo: () => {
			if (original !== undefined) setPrompt(original);
		},
	};
}
