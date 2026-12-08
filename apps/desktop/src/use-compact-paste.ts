import {
	type ClipboardEvent,
	type RefObject,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {
	applyDisplayChange,
	type CompactDraft,
	type CompactEdit,
	copyRange,
	pasteText,
	plainDraft,
	replaceRange,
	visibleBlocks,
} from "./compact-paste";

/**
 * The prompt draft owns the full text; placeholders live only in the composer.
 * Sending, recalling, improving or switching chats replaces the full text and
 * drops the placeholders.
 */
export function useCompactPaste(
	full: string,
	setFull: (value: string) => void,
	context: string | undefined,
	textarea: RefObject<HTMLTextAreaElement | null>,
	maxLength: number,
) {
	const [state, setState] = useState<{
		context: string | undefined;
		draft: CompactDraft;
		sequence: number;
	}>({ context, draft: plainDraft(full), sequence: 0 });
	const current =
		state.context !== context
			? plainDraft(full)
			: state.draft.full === full
				? state.draft
				: // Text appended to the draft, such as attached file paths, keeps the placeholders.
					full.startsWith(state.draft.full)
					? {
							...state.draft,
							full,
							display:
								state.draft.display + full.slice(state.draft.full.length),
						}
					: plainDraft(full);
	const sequence = state.context === context ? state.sequence : 0;
	const cursor = useRef<number>();
	useLayoutEffect(() => {
		if (cursor.current === undefined || !textarea.current) return;
		textarea.current.setSelectionRange(cursor.current, cursor.current);
		cursor.current = undefined;
	});
	function commit(edit: CompactEdit, nextSequence = sequence) {
		setState({ context, draft: edit.draft, sequence: nextSequence });
		cursor.current = edit.cursor;
		if (edit.draft.full !== full) setFull(edit.draft.full);
	}
	const blocks = visibleBlocks(current);
	return {
		value: current.display,
		blocks,
		onChange: (value: string) =>
			commit(
				applyDisplayChange(
					current,
					value,
					textarea.current?.selectionEnd,
					maxLength,
				),
			),
		/** Returns true when the paste was handled by the composer. */
		onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => {
			const { selectionStart, selectionEnd } = event.currentTarget;
			const edit = pasteText(
				current,
				sequence,
				event.clipboardData.getData("text/plain"),
				selectionStart,
				selectionEnd,
				maxLength,
			);
			if (!edit) return false;
			event.preventDefault();
			commit(edit, edit.sequence);
			return true;
		},
		onCopy: (event: ClipboardEvent<HTMLTextAreaElement>) => {
			if (blocks.length === 0) return;
			const { selectionStart, selectionEnd } = event.currentTarget;
			event.clipboardData.setData(
				"text/plain",
				copyRange(current, selectionStart, selectionEnd),
			);
			event.preventDefault();
		},
		onCut: (event: ClipboardEvent<HTMLTextAreaElement>) => {
			if (blocks.length === 0) return;
			const { selectionStart, selectionEnd } = event.currentTarget;
			if (selectionStart === selectionEnd) return;
			event.clipboardData.setData(
				"text/plain",
				copyRange(current, selectionStart, selectionEnd),
			);
			event.preventDefault();
			commit(
				replaceRange(
					current,
					selectionStart,
					selectionEnd,
					"",
					current.blocks,
					maxLength,
				),
			);
		},
		/** Shows the complete text in the composer; it stays the same draft. */
		expand: () => setState({ context, draft: plainDraft(full), sequence }),
	};
}
