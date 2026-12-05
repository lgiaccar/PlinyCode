import { useEffect, useRef, useState } from "react";
import { maxTaskTitleLength, type State, type Task } from "./contracts";

export function RenameChatDialog({
	chat,
	onState,
	onClose,
}: {
	chat: Pick<Task, "id" | "title">;
	onState: (state: State) => void;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const [title, setTitle] = useState(chat.title);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		dialog.current?.showModal();
		input.current?.select();
	}, []);

	async function save() {
		if (saving || !title.trim()) return;
		setSaving(true);
		setError("");
		try {
			const result = await window.plinycode.invoke({
				type: "renameTask",
				id: chat.id,
				title: title.trim(),
			});
			onState(result.state);
			dialog.current?.close();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setSaving(false);
		}
	}

	return (
		<dialog
			ref={dialog}
			className="modal rename-chat-dialog"
			aria-labelledby="rename-chat-heading"
			onClose={onClose}
			onCancel={(event) => {
				if (saving) event.preventDefault();
			}}
		>
			<h2 id="rename-chat-heading">Rename chat</h2>
			<form
				className="project-form"
				onSubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<label>
					Chat name
					<input
						ref={input}
						value={title}
						maxLength={maxTaskTitleLength}
						required
						readOnly={saving}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</label>
				{error && <p role="alert">{error}</p>}
				<div className="modal-actions">
					<button
						type="button"
						disabled={saving}
						onClick={() => dialog.current?.close()}
					>
						Cancel
					</button>
					<button
						type="submit"
						className="send"
						disabled={saving || !title.trim()}
					>
						Save
					</button>
				</div>
			</form>
		</dialog>
	);
}
