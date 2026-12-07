import type { Action, Project, Task } from "./contracts";
import { canChooseWorktree, taskFolders } from "./project-folders";

/** Where the open chat edits, and its worktree choices before the first run. */
export function ComposerDestination({
	task,
	project,
	pendingWorktree,
	setPendingWorktree,
	sending,
	cached,
	setCached,
	invoke,
}: {
	task: Task;
	project: Project;
	pendingWorktree?: { id: string; checked: boolean };
	setPendingWorktree: (value?: { id: string; checked: boolean }) => void;
	sending: boolean;
	cached: boolean;
	setCached: (cached: boolean) => void;
	invoke: (action: Action) => Promise<boolean>;
}) {
	return (
		<div className="composer-destination">
			<span title={taskFolders(task, project).join("\n")}>
				{task.worktree
					? "Isolated worktree"
					: taskFolders(task, project).length > 1
						? "Project folders"
						: "Project folder"}
				{" · "}
				{task.branch ?? project.name}
			</span>
			{canChooseWorktree(task, project) && (
				<label>
					<input
						type="checkbox"
						checked={
							pendingWorktree?.id === task.id
								? pendingWorktree.checked
								: task.worktree
						}
						disabled={sending || !!pendingWorktree}
						onChange={async (event) => {
							const checked = event.target.checked;
							setPendingWorktree({ id: task.id, checked });
							setCached(false);
							await invoke({
								type: "setWorktree",
								id: task.id,
								worktree: checked,
							});
							setPendingWorktree(undefined);
						}}
					/>{" "}
					Run in worktree
				</label>
			)}
			{task.worktree && project?.worktreeSource !== "local" && !task.cwd && (
				<label>
					<input
						type="checkbox"
						checked={cached}
						onChange={(e) => setCached(e.target.checked)}
					/>{" "}
					Explicitly use last fetched revision
				</label>
			)}
		</div>
	);
}
