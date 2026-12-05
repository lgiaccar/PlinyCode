import { useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AttachedFiles } from "./attached-files";
import type { Action, Message } from "./contracts";
import { draftPrompt, splitDraftPrompt } from "./drafts";
import { webLink } from "./links";

export function ChatMessage({
	entry,
	taskId,
	busy,
	invoke,
}: {
	entry: Message;
	taskId: string;
	busy: boolean;
	invoke: (action: Action) => Promise<boolean>;
}) {
	const [editing, setEditing] = useState(false);
	const original = useMemo(
		() => (entry.role === "user" ? splitDraftPrompt(entry.text) : { text: "" }),
		[entry.role, entry.text],
	);
	const [edit, setEdit] = useState(original);
	const [copied, setCopied] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	return (
		<article className={`message ${entry.role}`}>
			<div className="message-heading">
				<div className="speaker">
					{entry.role === "user" ? "You" : "PlinyCode"}
				</div>
				<div className="message-actions">
					<button
						type="button"
						onClick={async () => {
							if (
								await invoke({
									type: "copyMessage",
									id: taskId,
									messageId: entry.id,
								})
							)
								setCopied(true);
						}}
					>
						{copied ? "Copied" : "Copy"}
					</button>
					{entry.role === "user" && (
						<button
							type="button"
							disabled={busy || submitting}
							onClick={() => {
								setEdit(original);
								setEditing(true);
							}}
						>
							Edit and restart
						</button>
					)}
				</div>
			</div>
			{editing ? (
				<form
					className="message-editor"
					onSubmit={async (event) => {
						event.preventDefault();
						setSubmitting(true);
						try {
							if (
								await invoke({
									type: "restartFrom",
									id: taskId,
									messageId: entry.id,
									prompt: draftPrompt(edit),
								})
							)
								setEditing(false);
						} finally {
							setSubmitting(false);
						}
					}}
				>
					<textarea
						aria-label="Edit earlier prompt"
						value={edit.text}
						onChange={(event) => setEdit({ ...edit, text: event.target.value })}
						disabled={submitting}
					/>
					<AttachedFiles
						files={edit.files}
						disabled={submitting}
						remove={(path) =>
							setEdit({
								...edit,
								files: edit.files?.filter((file) => file !== path),
							})
						}
					/>
					<p>
						Restart replaces this prompt and removes later messages from the
						conversation. Files and external actions are not undone.
					</p>
					<button
						type="submit"
						disabled={
							busy || submitting || (!edit.text.trim() && !edit.files?.length)
						}
					>
						Restart from here
					</button>{" "}
					<button
						type="button"
						disabled={submitting}
						onClick={() => setEditing(false)}
					>
						Cancel edit
					</button>
				</form>
			) : entry.role === "user" ? (
				<>
					<div className="prompt-text">{original.text}</div>
					<AttachedFiles files={original.files} />
				</>
			) : (
				<Markdown
					remarkPlugins={[remarkGfm]}
					components={{
						a: ({ href, children }) =>
							webLink(href ?? "") ? (
								<a
									href={href}
									title={href}
									onClick={(event) => {
										event.preventDefault();
										void invoke({ type: "openLink", url: href ?? "" });
									}}
								>
									{children}
								</a>
							) : (
								<span>{children}</span>
							),
						img: ({ alt }) => <span>[Image: {alt}]</span>,
					}}
				>
					{entry.text || (busy ? "Working…" : "")}
				</Markdown>
			)}
		</article>
	);
}
