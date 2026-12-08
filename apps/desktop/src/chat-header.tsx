import type { Action, Project, Task } from "./contracts";
import { DesktopIcon } from "./desktop-icon";
import { taskFolders } from "./project-folders";

/** The open chat's title, status and actions, and its worktree branch. */
export function ChatHeader({
	task,
	project,
	busy,
	terminalOpen,
	onToggleTerminal,
	invoke,
	onReview,
	onCreatePr,
}: {
	task: Task;
	project?: Project;
	busy: boolean;
	terminalOpen: boolean;
	onToggleTerminal: () => void;
	invoke: (action: Action) => Promise<boolean>;
	onReview: () => void;
	onCreatePr: () => void;
}) {
	return (
		<>
			<header>
				<div>
					<div className="eyebrow">
						{project?.name} /{" "}
						{task.worktree
							? "ISOLATED WORKTREE"
							: (task.folders?.length ?? 1) > 1
								? `${task.folders?.length} PROJECT FOLDERS`
								: "PROJECT FOLDER"}
					</div>
					<h1>{task.title}</h1>
					{!task.worktree && (task.folders?.length ?? 0) > 1 && (
						<small>Edits apply directly to these project folders.</small>
					)}
				</div>
				<div className="header-actions">
					<span className={`badge ${task.status}`}>
						{task.status.replaceAll("_", " ")}
					</span>
					{project && taskFolders(task, project).length > 1 ? (
						<select
							aria-label="Open project folder"
							value=""
							onChange={(event) => {
								if (event.target.value)
									void invoke({
										type: "openFolder",
										id: task.id,
										folder: event.target.value,
									});
							}}
						>
							<option value="">Open folder...</option>
							{taskFolders(task, project).map((folder) => (
								<option key={folder} value={folder}>
									{folder}
								</option>
							))}
						</select>
					) : (
						<button
							type="button"
							onClick={() => invoke({ type: "openFolder", id: task.id })}
						>
							Open folder ↗
						</button>
					)}
					<button
						type="button"
						aria-expanded={terminalOpen}
						aria-controls={terminalOpen ? "command-terminal" : undefined}
						onClick={onToggleTerminal}
					>
						Terminal
					</button>
					<button type="button" onClick={onReview}>
						Review diff
					</button>
					<button
						type="button"
						disabled={!task.messages.length}
						onClick={() => invoke({ type: "exportMarkdown", id: task.id })}
					>
						Export Markdown
					</button>
					{task.worktree && (
						<button type="button" disabled={busy} onClick={onCreatePr}>
							Create PR
						</button>
					)}
				</div>
			</header>
			{task.branch && (
				<div className="branch">
					<strong className="branch-name">
						<DesktopIcon name="branch" />
						{task.branch}
					</strong>
					<span title={task.cwd}>{task.cwd}</span>
				</div>
			)}
		</>
	);
}
