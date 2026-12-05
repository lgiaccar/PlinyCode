import { useEffect, useRef, useState } from "react";
import {
	type ContextEntry,
	type ContextKind,
	contextKinds,
	type DesktopContext,
} from "./context-contracts";
import { type Action, active, type Task } from "./contracts";

export function ContextControls({
	task,
	invoke,
	onSelecting,
	onDialogOpenChange,
}: {
	task: Task;
	invoke: (action: Action) => Promise<boolean>;
	onSelecting: (id: string, selecting: boolean) => void;
	onDialogOpenChange: (open: boolean) => void;
}) {
	const busy = active(task);
	const [preview, setPreview] = useState<DesktopContext>();
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [open, setOpen] = useState(false);
	const [tab, setTab] = useState<ContextKind>("agents");
	const [revision, refresh] = useState(0);
	const dialog = useRef<HTMLDialogElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Folder changes and explicit refreshes must rescan the host, whose inputs are resolved from the task ID.
	useEffect(() => {
		if (busy) return;
		let current = true;
		setLoading(true);
		setError("");
		void window.plinycode
			.invoke({ type: "loadContext", id: task.id })
			.then(
				(result) => {
					if (current) setPreview(result.context);
				},
				(failure) => {
					if (current) {
						setPreview(undefined);
						setError(String(failure));
					}
				},
			)
			.finally(() => {
				if (current) setLoading(false);
			});
		return () => {
			current = false;
		};
	}, [task.id, task.cwd, busy, revision]);
	useEffect(() => {
		const focus = () => refresh((value) => value + 1);
		window.addEventListener("focus", focus);
		return () => window.removeEventListener("focus", focus);
	}, []);
	useEffect(() => {
		if (!open) return;
		dialog.current?.showModal();
		onDialogOpenChange(true);
		return () => onDialogOpenChange(false);
	}, [open, onDialogOpenChange]);
	const context = busy ? task.loadedContext : preview;
	const entries = context?.[tab].filter((entry) => !entry.error) ?? [];
	const controlsDisabled = busy || saving || loading;
	async function setEnabled(enabled: boolean, path?: string) {
		setSaving(true);
		onSelecting(task.id, true);
		try {
			if (
				await invoke({
					type: "setContextEnabled",
					id: task.id,
					kind: tab,
					path,
					enabled,
				})
			) {
				setLoading(true);
				refresh((value) => value + 1);
			} else {
				setError(
					"Could not save this change. Refresh the panel and try again.",
				);
			}
		} finally {
			setSaving(false);
			onSelecting(task.id, false);
		}
	}
	const selectedDisabled = context?.agents.some(
		(entry) => entry.name === task.agent && entry.disabled,
	);
	const agents =
		context?.agents.filter((agent) => !agent.error && !agent.disabled) ?? [];
	return (
		<div className="context-controls">
			<label>
				Agent
				<select
					aria-label="Select agent"
					value={task.agent ?? ""}
					disabled={busy || loading || saving}
					onChange={async (event) => {
						setSaving(true);
						onSelecting(task.id, true);
						try {
							await invoke({
								type: "selectAgent",
								id: task.id,
								agent: event.target.value || undefined,
							});
						} finally {
							setSaving(false);
							onSelecting(task.id, false);
						}
					}}
				>
					<option value="">Generic Agent</option>
					{task.agent && !agents.some((agent) => agent.name === task.agent) && (
						<option value={task.agent}>
							{task.agent}{" "}
							{selectedDisabled
								? "(disabled; using Generic Agent)"
								: "(unavailable)"}
						</option>
					)}
					{agents.map((agent) => (
						<option key={agent.path} value={agent.name}>
							{agent.name}
						</option>
					))}
				</select>
			</label>
			<button
				type="button"
				onClick={() => {
					refresh((value) => value + 1);
					setOpen(true);
				}}
			>
				Agents, skills &amp; rules
			</button>
			{error && (
				<span role="alert" className="context-error">
					Could not load context. Open the panel to retry.
				</span>
			)}
			{open && (
				<dialog
					ref={dialog}
					className="context-panel"
					onClose={() => setOpen(false)}
					aria-label="Agents, skills and rules"
				>
					<div className="context-heading">
						<h2>Agents, skills &amp; rules</h2>
						<button type="button" onClick={() => dialog.current?.close()}>
							Close
						</button>
					</div>
					<p>
						{busy ? "Loaded for this run" : "Available for the next message"}.
						Rules apply by file scope; skill instructions are read when used.
					</p>
					<p className="context-path">
						Primary folder: {context?.cwd ?? task.cwd ?? "Loading…"}
					</p>
					<p>Additional project folders are read by the agent as needed.</p>
					<div
						className="context-tabs"
						role="tablist"
						aria-label="Context types"
					>
						{contextKinds.map((kind) => (
							<button
								type="button"
								key={kind}
								role="tab"
								aria-selected={tab === kind}
								aria-controls="context-entries"
								id={`context-${kind}`}
								onClick={() => setTab(kind)}
							>
								{kind[0].toUpperCase() + kind.slice(1)} (
								{context?.[kind].length ?? 0})
							</button>
						))}
						{!busy && (
							<button
								type="button"
								disabled={loading}
								onClick={() => refresh((value) => value + 1)}
							>
								Refresh
							</button>
						)}
					</div>
					{!busy && loading && <output>Loading context…</output>}
					{!busy && error && (
						<p role="alert" className="context-error">
							{error}
						</p>
					)}
					<div
						id="context-entries"
						role="tabpanel"
						aria-labelledby={`context-${tab}`}
						className="context-entries"
					>
						{!busy && entries.length > 0 && (
							<div className="context-tabs">
								<button
									type="button"
									disabled={
										controlsDisabled ||
										entries.every((entry) => !entry.disabled)
									}
									onClick={() => void setEnabled(true)}
								>
									Enable all {tab}
								</button>
								<button
									type="button"
									disabled={
										controlsDisabled || entries.every((entry) => entry.disabled)
									}
									onClick={() => void setEnabled(false)}
								>
									Disable all {tab}
								</button>
							</div>
						)}
						{context && !context[tab].length && <p>No {tab} found.</p>}
						{busy && !context && (
							<p>Waiting for the task to load its context…</p>
						)}
						{context?.[tab].map((entry) => (
							<ContextRow
								key={entry.path}
								entry={entry}
								selected={
									tab === "agents" &&
									entry.name === task.agent &&
									!entry.disabled
								}
								readOnly={busy}
								disabled={controlsDisabled}
								onChange={(enabled) => void setEnabled(enabled, entry.path)}
							/>
						))}
					</div>
				</dialog>
			)}
		</div>
	);
}

function ContextRow({
	entry,
	selected,
	readOnly,
	disabled,
	onChange,
}: {
	entry: ContextEntry;
	selected: boolean;
	readOnly: boolean;
	disabled: boolean;
	onChange: (enabled: boolean) => void;
}) {
	return (
		<article className="context-entry">
			{!readOnly && !entry.error && (
				<input
					type="checkbox"
					aria-label={`Enable ${entry.name}`}
					checked={!entry.disabled}
					disabled={disabled}
					onChange={(event) => onChange(event.target.checked)}
				/>
			)}
			<strong>{entry.name}</strong>{" "}
			<small>
				{entry.scope}
				{selected ? " · Selected" : ""}
				{entry.disabled ? " · Disabled" : ""}
				{entry.error ? " · Could not load" : ""}
			</small>
			{entry.description && <p>{entry.description}</p>}
			<div className="context-path">{entry.path}</div>
			{entry.error && <p className="context-error">{entry.error}</p>}
			{entry.warnings?.map((warning) => (
				<p key={warning} className="context-error">
					{warning}
				</p>
			))}
		</article>
	);
}
