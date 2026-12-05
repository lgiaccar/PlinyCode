import { useEffect, useRef, useState } from "react";
import { active, type Project, type Task } from "./contracts";
import type {
	ChangeFile,
	ChangeFolder,
	ChangeStatus,
	FilePreview,
} from "./review-contracts";

const descriptions: Record<ChangeStatus, string> = {
	A: "Added",
	M: "Modified",
	D: "Deleted",
	R: "Renamed",
	T: "Type changed",
	U: "Unmerged",
	"?": "Untracked",
};

function folderName(folder: string) {
	return folder.split(/[\\/]/).filter(Boolean).at(-1) || folder;
}

function patchRows(patch: string) {
	let oldLine = 0;
	let newLine = 0;
	return patch.split("\n").map((line, index) => {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		let oldNumber: number | undefined;
		let newNumber: number | undefined;
		if (hunk) {
			oldLine = Number(hunk[1]);
			newLine = Number(hunk[2]);
		} else {
			if (line.startsWith("-") || line.startsWith(" ")) oldNumber = oldLine++;
			if (line.startsWith("+") || line.startsWith(" ")) newNumber = newLine++;
		}
		const kind = hunk
			? "hunk"
			: line.startsWith("+")
				? "added"
				: line.startsWith("-")
					? "deleted"
					: "context";
		return (
			<tr key={index} className={`review-line ${kind}`}>
				<td>{oldNumber}</td>
				<td>{newNumber}</td>
				<td>
					<code>{line}</code>
				</td>
			</tr>
		);
	});
}

function Patch({
	taskId,
	folder,
	file,
}: {
	taskId: string;
	folder: number;
	file: ChangeFile;
}) {
	const [preview, setPreview] = useState<FilePreview>();
	useEffect(() => {
		let current = true;
		void window.plinycode
			.invoke({
				type: "diffFile",
				id: taskId,
				folder,
				path: file.path,
				untracked: file.status === "?",
				previousPath: file.previousPath,
			})
			.then(
				(result) => {
					if (current)
						setPreview(
							result.filePreview ?? { message: "No preview available." },
						);
				},
				(error) => {
					if (current) setPreview({ message: String(error) });
				},
			);
		return () => {
			current = false;
		};
	}, [taskId, folder, file]);
	return (
		<section className="review-detail" aria-label="File preview">
			<div className="review-file-heading">
				<strong>{file.path}</strong>
				<small>
					{descriptions[file.status]}
					{file.previousPath ? ` from ${file.previousPath}` : ""}
				</small>
			</div>
			<section className="review-code" aria-label="Scrollable file changes">
				{!preview && <output>Loading preview…</output>}
				{preview?.patch && (
					<table aria-label="Unified diff">
						<thead>
							<tr>
								<th>Old</th>
								<th>New</th>
								<th>Change</th>
							</tr>
						</thead>
						<tbody>{patchRows(preview.patch)}</tbody>
					</table>
				)}
				{preview?.message && <p className="review-note">{preview.message}</p>}
			</section>
		</section>
	);
}

export function ChangeReviewDialog({
	task,
	project,
	close,
	openPr,
}: {
	task: Task;
	project: Project;
	close: () => void;
	openPr: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [folders, setFolders] = useState<ChangeFolder[]>();
	const [selection, select] = useState<{ folder: number; file: ChangeFile }>();
	const [error, setError] = useState("");
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	useEffect(() => {
		let current = true;
		void window.plinycode.invoke({ type: "diff", id: task.id }).then(
			(result) => {
				if (!current) return;
				const groups = result.diff ?? [];
				setFolders(groups);
				const first = groups.findIndex((group) => group.files.length > 0);
				if (first >= 0) select({ folder: first, file: groups[first].files[0] });
			},
			(failure) => {
				if (current) setError(String(failure));
			},
		);
		return () => {
			current = false;
		};
	}, [task.id]);
	const target =
		task.pullRequest?.target ||
		(task.sourceProject ?? project).target ||
		task.baseBranch;
	const canOpenPr =
		task.worktree && task.cwd && task.branch && task.baseCommit && target;
	return (
		<dialog
			ref={dialog}
			className="change-review"
			aria-labelledby="change-review-title"
			onClose={close}
		>
			<div className="review-heading">
				<h2 id="change-review-title">Changes in this task</h2>
				<button type="button" onClick={() => dialog.current?.close()}>
					Close review
				</button>
			</div>
			{error ? (
				<p role="alert">{error}</p>
			) : !folders ? (
				<output>Loading changed files…</output>
			) : !folders.length ? (
				<p>No working folder has been prepared.</p>
			) : (
				<div className="review-layout">
					<nav className="review-files" aria-label="Changed files by folder">
						{folders.map((group, folder) => (
							<section key={group.folder}>
								<h3 title={group.folder}>
									{task.worktree
										? (task.sourceProject ?? project).name
										: folders.some(
													(other) =>
														other !== group &&
														folderName(other.folder) ===
															folderName(group.folder),
												)
											? group.folder
											: folderName(group.folder)}{" "}
									<small>
										{group.files.length}{" "}
										{group.files.length === 1 ? "file" : "files"}
									</small>
								</h3>
								{!group.files.length && <p>{group.message || "No changes."}</p>}
								{group.files.map((file) => (
									<button
										type="button"
										key={JSON.stringify([file.status, file.path])}
										className="review-file"
										aria-label={`${descriptions[file.status]} ${file.path}${file.added === undefined ? "" : `, ${file.added} additions, ${file.deleted} deletions`}`}
										aria-pressed={
											selection?.folder === folder && selection.file === file
										}
										onClick={() => select({ folder, file })}
									>
										<span
											className={`review-status status-${file.status}`}
											aria-hidden="true"
										>
											{file.status}
										</span>
										<span className="review-path">{file.path}</span>
										{file.added !== undefined && (
											<span className="review-counts">
												+{file.added} −{file.deleted}
											</span>
										)}
									</button>
								))}
							</section>
						))}
					</nav>
					{selection ? (
						<Patch
							key={JSON.stringify([
								selection.folder,
								selection.file.status,
								selection.file.path,
							])}
							taskId={task.id}
							folder={selection.folder}
							file={selection.file}
						/>
					) : (
						<p className="review-empty">No changed files to preview.</p>
					)}
				</div>
			)}
			{canOpenPr && (
				<div className="review-footer">
					<span>
						PR target <strong>{target}</strong>
					</span>
					<button
						type="button"
						className="send"
						disabled={active(task)}
						onClick={openPr}
					>
						{task.pullRequest?.url ? "View PR details" : "Create draft PR…"}
					</button>
				</div>
			)}
		</dialog>
	);
}
