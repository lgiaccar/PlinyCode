import type { AgentEvent } from "@plinycode/core";
import { StreamRedactor } from "@plinycode/shared/node";
import type { WorkerEvent } from "./contracts";

/** Each model reply has independent redaction buffers for its answer and visible thinking. */
export class ReplyStream {
	private channels;
	constructor(
		secrets: string[],
		private send: (event: WorkerEvent) => void,
	) {
		this.channels = {
			text: { redactor: new StreamRedactor(secrets), started: false },
			thinking: { redactor: new StreamRedactor(secrets), started: false },
		};
	}

	accept(event: AgentEvent) {
		if (event.type === "content_start") {
			if (event.contentType === "text" && event.text)
				this.push("text", event.text);
			if (
				event.contentType === "reasoning" &&
				!event.redacted &&
				event.reasoning
			)
				this.push("thinking", event.reasoning);
		} else if (event.type === "content_end") {
			// The reasoning snapshot can include opaque provider data without a redaction flag.
			if (event.contentType === "reasoning") this.finish("thinking");
			if (event.contentType === "text") {
				if (!this.channels.text.started && event.text)
					this.push("text", event.text);
				this.finish("text");
			}
		} else if (event.type === "iteration_end") this.finishReply();
	}

	finishReply() {
		this.finish("thinking");
		this.finish("text");
	}

	private push(type: "text" | "thinking", chunk: string) {
		const channel = this.channels[type];
		const text = channel.redactor.push(chunk);
		if (text || !channel.started)
			this.send({ type, text, start: !channel.started });
		channel.started = true;
	}

	private finish(type: "text" | "thinking") {
		const channel = this.channels[type];
		const text = channel.redactor.flush();
		if (text) this.send({ type, text });
		channel.started = false;
	}
}
