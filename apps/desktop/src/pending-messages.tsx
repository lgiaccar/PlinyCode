import type { Action, Task } from "./contracts";

/** Follow-ups and steering messages waiting for the agent. */
export function PendingMessages({
	task,
	moveDisabled,
	movePendingToDraft,
	invoke,
}: {
	task: Task;
	moveDisabled: boolean;
	movePendingToDraft: (id: string, text: string) => Promise<void>;
	invoke: (action: Action) => Promise<boolean>;
}) {
	return (
		<div className="pending-messages">
			{(task.pendingMessages ?? []).map((entry) => (
				<div className="pending-message" key={entry.id}>
					<strong>
						{entry.status === "held"
							? "Not resent — review before sending"
							: entry.status === "sending"
								? "Waiting for agent boundary"
								: entry.delivery === "steer"
									? "Steering queued"
									: "Follow-up queued"}
					</strong>
					<pre>{entry.text}</pre>
					{entry.status !== "sending" && (
						<>
							<button
								type="button"
								disabled={moveDisabled}
								onClick={() => void movePendingToDraft(entry.id, entry.text)}
							>
								Move to draft
							</button>
							<button
								type="button"
								onClick={() =>
									invoke({
										type: "removePending",
										id: task.id,
										messageId: entry.id,
									})
								}
							>
								Remove
							</button>
						</>
					)}
				</div>
			))}
		</div>
	);
}
