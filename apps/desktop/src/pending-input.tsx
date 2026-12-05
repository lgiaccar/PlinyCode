import { type RefObject, useRef, useState } from "react";
import type { TaskInput } from "./contracts";

/** Legacy workers put the tool name and a JSON argument object in the same string. */
function approvalPreview(text: string) {
	const newline = text.indexOf("\n");
	if (newline < 0) return;
	const tool = text.slice(0, newline);
	const args = text.slice(newline + 1);
	try {
		const input: unknown = JSON.parse(args);
		if (!input || typeof input !== "object") return;
		let targets: unknown;
		if ("commands" in input) targets = input.commands;
		else if ("files" in input && Array.isArray(input.files))
			targets = input.files.map((file) =>
				typeof file === "string" ? file : file?.path,
			);
		else if ("path" in input) targets = [input.path];
		else if ("command" in input) targets = [input.command];
		if (
			Array.isArray(targets) &&
			targets.length &&
			targets.every((target) => typeof target === "string" && target.trim())
		)
			return { tool, targets: targets.join("\n"), args };
	} catch {
		// Other approvals, including connection requests, are already plain text.
	}
}

export function PendingInput({
	input,
	card,
	onReply,
}: {
	input: TaskInput;
	card: RefObject<HTMLElement>;
	onReply: (value: string) => Promise<boolean>;
}) {
	const [reply, setReply] = useState("");
	const [sending, setSending] = useState(false);
	const inFlight = useRef(false);
	const approval = input.kind === "approval";
	const preview = approval && approvalPreview(input.text);
	async function submit(value: string) {
		if (inFlight.current || !value.trim()) return;
		inFlight.current = true;
		setSending(true);
		if (!(await onReply(value))) {
			inFlight.current = false;
			setSending(false);
		}
	}
	return (
		<section
			ref={card}
			className="input-card"
			aria-labelledby="pending-input-title"
			tabIndex={-1}
		>
			<strong id="pending-input-title">
				{approval ? "Permission requested" : "PlinyCode has a question"}
			</strong>
			{preview ? (
				<>
					<p>{preview.tool}</p>
					<pre>{preview.targets}</pre>
					<details>
						<summary>Full arguments</summary>
						<pre>{preview.args}</pre>
					</details>
				</>
			) : (
				<pre>{input.text}</pre>
			)}
			{approval ? (
				<div className="input-actions">
					<button
						type="button"
						disabled={sending}
						onClick={() => submit("yes")}
					>
						Allow once
					</button>
					<button type="button" disabled={sending} onClick={() => submit("no")}>
						Deny
					</button>
				</div>
			) : (
				<>
					{Boolean(input.choices?.length) && (
						<div className="input-actions">
							{Array.from(new Set(input.choices))
								.filter((choice) => choice.trim())
								.map((choice) => (
									<button
										type="button"
										key={choice}
										disabled={sending}
										onClick={() => submit(choice)}
									>
										{choice}
									</button>
								))}
						</div>
					)}
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void submit(reply);
						}}
					>
						<input
							aria-label="Answer"
							placeholder={
								input.choices?.length
									? "Or type your answer"
									: "Type your answer"
							}
							maxLength={100_000}
							value={reply}
							disabled={sending}
							onChange={(event) => setReply(event.target.value)}
						/>
						<button type="submit" disabled={sending || !reply.trim()}>
							Reply
						</button>
					</form>
				</>
			)}
		</section>
	);
}
