import type { Action, State, Task } from "./contracts";

/** Background commands the open chat started, with their latest output. */
export function CommandPanel({
	state,
	task,
	invoke,
}: {
	state: State;
	task: Task;
	invoke: (action: Action) => Promise<boolean>;
}) {
	return (
		<div className="command-panel">
			{(state.commands ?? [])
				.filter((command) => command.taskId === task.id)
				.map((command) => (
					<details key={command.id}>
						<summary>
							Command · {command.status} · {command.command.slice(0, 90)}
						</summary>
						<pre>{command.output || "Waiting for output…"}</pre>
						{command.status === "running" && (
							<button
								type="button"
								onClick={() =>
									invoke({
										type: "stopCommand",
										id: task.id,
										commandId: command.id,
									})
								}
							>
								Stop command
							</button>
						)}
						<small>Most recent output (up to 100,000 characters)</small>
					</details>
				))}
		</div>
	);
}
