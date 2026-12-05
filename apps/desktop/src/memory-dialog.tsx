import { useEffect, useRef, useState } from "react";
import type { DesktopMemory, MemoryAction } from "./memory-contracts";

type Scope = DesktopMemory["scopes"][number];
type Entry = DesktopMemory["entries"][number];
export type MemoryRequest =
	| { kind: "manage" }
	| { kind: "remember"; text: string; scope: Scope }
	| { kind: "forget"; text: string };

const scopeLabels = {
	user: "Personal · all projects",
	repo: "This repository",
	group: "This organization or project group",
} satisfies Record<Scope, string>;

export function parseMemoryCommand(
	prompt: string,
): Exclude<MemoryRequest, { kind: "manage" }> | undefined {
	const command = /^\/(remember|forget)(?:\s+([\s\S]*))?$/i.exec(prompt.trim());
	if (!command) return;
	const text = command[2]?.trim() ?? "";
	if (command[1].toLowerCase() === "forget") return { kind: "forget", text };
	const option = /^--(user|repo|group)(?:\s+|$)/.exec(text);
	return {
		kind: "remember",
		scope: (option?.[1] as Scope | undefined) ?? "user",
		text: text.slice(option?.[0].length ?? 0),
	};
}

export function MemoryDialog({
	id,
	folder,
	request,
	onClose,
}: {
	id?: string;
	folder?: string;
	request: MemoryRequest;
	onClose: (notice?: string) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [memory, setMemory] = useState<DesktopMemory>();
	const [busy, setBusy] = useState(true);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [query, setQuery] = useState(
		request.kind === "forget" ? request.text : "",
	);
	const [editor, setEditor] = useState<
		{ scope: Scope; text: string; original?: Entry } | undefined
	>(
		request.kind === "remember"
			? { scope: request.scope, text: request.text }
			: undefined,
	);
	const [removing, setRemoving] = useState<Entry>();
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	useEffect(() => {
		let current = true;
		void window.plinycode
			.invoke({ type: "listMemory", id })
			.then((result) => {
				if (current) setMemory(result.memory);
			})
			.catch((failure) => {
				if (current) setError(String(failure));
			})
			.finally(() => {
				if (current) setBusy(false);
			});
		return () => {
			current = false;
		};
	}, [id]);

	async function perform(action: MemoryAction) {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const result = await window.plinycode.invoke(action);
			const updated = result.memory;
			if (!updated) throw new Error("Could not read the memory list.");
			setMemory((previous) =>
				action.type === "listMemory"
					? updated
					: { ...updated, captured: updated.captured ?? previous?.captured },
			);
			if (action.type === "listMemory") return;
			const label = updated.scope ?? editor?.scope ?? removing?.scope;
			const verb = action.type === "removeMemory" ? "Removed" : "Saved";
			const message = label
				? `${verb} memory (${scopeLabels[label]}).`
				: `${verb} memory.`;
			if (request.kind !== "manage") {
				onClose(message);
				return;
			}
			setNotice(message);
			setRemoving(undefined);
			setEditor(undefined);
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusy(false);
		}
	}

	const words = query.trim().toLowerCase().split(/\s+/);
	const matches =
		memory?.entries.filter((entry) =>
			words.every((word) => entry.text.toLowerCase().includes(word)),
		) ?? [];
	const editingExisting = !!editor?.original;
	const canSave =
		editor &&
		!busy &&
		editor.text.trim() &&
		editor.text.length <= 600 &&
		memory?.scopes.includes(editor.scope);
	const heading =
		request.kind === "manage"
			? "Memory"
			: request.kind === "remember"
				? "Remember"
				: "Forget a memory";
	return (
		<dialog
			ref={dialog}
			className="modal memory-dialog"
			aria-labelledby="memory-heading"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
		>
			<h2 id="memory-heading">{heading}</h2>
			{folder && <p className="memory-folder">Project folder · {folder}</p>}
			{editor ? (
				<form
					className="memory-editor"
					onSubmit={(event) => {
						event.preventDefault();
						if (!canSave) return;
						void perform(
							editor.original
								? {
										type: "editMemory",
										id,
										entryId: editor.original.id,
										expectedText: editor.original.text,
										text: editor.text.trim(),
									}
								: {
										type: "saveMemory",
										id,
										scope: editor.scope,
										text: editor.text.trim(),
									},
						);
					}}
				>
					<label>
						Scope
						<select
							value={editor.scope}
							disabled={busy || editingExisting || !memory}
							onChange={(event) =>
								setEditor({ ...editor, scope: event.target.value as Scope })
							}
						>
							{(Object.keys(scopeLabels) as Scope[])
								.filter(
									(scope) =>
										scope === editor.scope || memory?.scopes.includes(scope),
								)
								.map((scope) => (
									<option
										key={scope}
										value={scope}
										disabled={!memory?.scopes.includes(scope)}
									>
										{scopeLabels[scope]}
									</option>
								))}
						</select>
					</label>
					{memory && !memory.scopes.includes(editor.scope) && (
						<p>Choose a scope available for this folder.</p>
					)}
					<label>
						Memory text
						<textarea
							rows={3}
							maxLength={600}
							required
							value={editor.text}
							disabled={busy}
							onChange={(event) =>
								setEditor({ ...editor, text: event.target.value })
							}
						/>
					</label>
					{editor.text.length > 600 && (
						<p>Shorten the memory to 600 characters or fewer.</p>
					)}
					<div className="modal-actions">
						<button
							type="button"
							disabled={busy}
							onClick={() =>
								request.kind === "manage" ? setEditor(undefined) : onClose()
							}
						>
							Cancel
						</button>
						<button type="submit" className="send" disabled={!canSave}>
							Save memory
						</button>
					</div>
				</form>
			) : removing ? (
				<>
					<p>Remove this saved memory?</p>
					<strong>{scopeLabels[removing.scope]}</strong>
					<blockquote>{removing.text}</blockquote>
					<div className="modal-actions">
						<button
							type="button"
							disabled={busy}
							onClick={() => setRemoving(undefined)}
						>
							Back
						</button>
						<button
							type="button"
							disabled={busy}
							onClick={() =>
								void perform({
									type: "removeMemory",
									id,
									entryId: removing.id,
									expectedText: removing.text,
								})
							}
						>
							Confirm removal
						</button>
					</div>
				</>
			) : (
				<>
					<label className="memory-filter">
						Find a memory
						<input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</label>
					{memory?.scopes.map((scope) => {
						const entries = matches.filter((entry) => entry.scope === scope);
						if (!entries.length) return null;
						return (
							<section className="memory-scope" key={scope}>
								<h3>{scopeLabels[scope]}</h3>
								<ul>
									{entries.map((entry) => (
										<li key={entry.id}>
											<span>{entry.text}</span>
											{request.kind === "manage" && (
												<button
													type="button"
													disabled={busy}
													onClick={() => {
														setNotice("");
														setEditor({
															original: entry,
															scope,
															text: entry.text,
														});
													}}
												>
													Edit
												</button>
											)}
											<button
												type="button"
												disabled={busy}
												onClick={() => {
													setNotice("");
													setRemoving(entry);
												}}
											>
												Remove…
											</button>
										</li>
									))}
								</ul>
							</section>
						);
					})}
					{memory && !matches.length && (
						<p>{query ? "No matching memories." : "No saved memories."}</p>
					)}
					{request.kind === "manage" && memory?.captured && (
						<details className="captured-memory">
							<summary>Memory captured for this chat</summary>
							<p>
								This chat used a budget of{" "}
								{memory.captured.budget.toLocaleString()} tokens. Saved edits
								apply to new chats.
							</p>
							<h4>Memory in the system prompt</h4>
							<pre>{memory.captured.text || "No memories selected."}</pre>
							<h4>Notes retrieved for the first message</h4>
							<pre>{memory.captured.relevant || "No notes selected."}</pre>
						</details>
					)}
					<div className="modal-actions">
						<button type="button" disabled={busy} onClick={() => onClose()}>
							Close
						</button>
						<button
							type="button"
							disabled={busy}
							onClick={() => void perform({ type: "listMemory", id })}
						>
							Refresh memories
						</button>
						{request.kind === "manage" && (
							<button
								type="button"
								disabled={busy || !memory}
								onClick={() => {
									setNotice("");
									setEditor({ scope: "user", text: "" });
								}}
							>
								Add memory
							</button>
						)}
					</div>
				</>
			)}
			{notice && <output>{notice}</output>}
			{error && <p role="alert">{error}</p>}
		</dialog>
	);
}
