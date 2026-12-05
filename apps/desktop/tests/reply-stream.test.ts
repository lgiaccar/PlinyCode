import { expect, test } from "bun:test";
import type { WorkerEvent } from "../src/contracts";
import { ReplyStream } from "../src/reply-stream";

test("thinking and answers stream independently and hide opaque reasoning snapshots", () => {
	const events: WorkerEvent[] = [];
	const reply = new ReplyStream(["private-key"], (event) => events.push(event));
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "Checking private-",
	});
	reply.accept({
		type: "content_start",
		contentType: "text",
		text: "Result private-",
	});
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "opaque",
		redacted: true,
	});
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "key.",
	});
	reply.accept({ type: "content_start", contentType: "text", text: "key!" });
	reply.accept({
		type: "content_end",
		contentType: "text",
		text: "Result private-key!",
	});
	reply.accept({
		type: "content_end",
		contentType: "reasoning",
		reasoning: "Checking private-key.opaque",
	});
	reply.finishReply();
	expect(events).toEqual([
		{ type: "thinking", text: "Checking ", start: true },
		{ type: "text", text: "Result ", start: true },
		{ type: "thinking", text: "[REDACTED].", start: false },
		{ type: "text", text: "[REDACTED]!", start: false },
	]);
});

test("steering and iteration boundaries finish pending chunks before the next reply", () => {
	const events: WorkerEvent[] = [];
	const reply = new ReplyStream(["workspace-token"], (event) =>
		events.push(event),
	);
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "Check work",
	});
	reply.finishReply();
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "Start again.",
	});
	reply.accept({
		type: "iteration_end",
		iteration: 2,
		hadToolCalls: true,
		toolCallCount: 1,
	});
	reply.accept({
		type: "content_start",
		contentType: "reasoning",
		reasoning: "opaque",
		redacted: true,
	});
	reply.accept({
		type: "content_end",
		contentType: "reasoning",
		reasoning: "opaque",
	});
	reply.accept({
		type: "content_end",
		contentType: "text",
		text: "Completed.",
	});
	expect(events).toEqual([
		{ type: "thinking", text: "Check ", start: true },
		{ type: "thinking", text: "work" },
		{ type: "thinking", text: "Start again.", start: true },
		{ type: "text", text: "Completed.", start: true },
	]);
});
