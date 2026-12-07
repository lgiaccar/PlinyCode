import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessage } from "../src/chat-message";
import { ReplyMarkdown } from "../src/reply-markdown";

function render(text: string, role: "user" | "assistant" = "assistant") {
	return renderToStaticMarkup(
		<ChatMessage
			entry={{ id: "m1", role, text, at: 0 }}
			taskId="t1"
			busy={false}
			invoke={async () => true}
		/>,
	);
}

test("replies render GitHub-style tables, task lists, strikethrough and autolinks", () => {
	const html = render(
		[
			"| File | Status |",
			"| --- | :---: |",
			"| a.ts | ok |",
			"",
			"- [x] built",
			"- [ ] released",
			"",
			"~~old~~ see https://example.com/docs",
		].join("\n"),
	);
	expect(html).toContain("<table>");
	expect(html).toContain("<th>File</th>");
	expect(html).toContain("<td>a.ts</td>");
	expect(html).toContain('class="task-list-item"');
	expect(html).toContain(
		'<input type="checkbox" disabled="" checked=""/> built',
	);
	expect(html).toContain("<del>old</del>");
	expect(html).toContain('href="https://example.com/docs"');
});

test("raw HTML in replies is still not rendered, and prompts stay plain text", () => {
	expect(render("<script>alert(1)</script> | not | a table |")).not.toContain(
		"<script>",
	);
	expect(render("| a | b |\n| - | - |", "user")).not.toContain("<table>");
});

test("fenced code is highlighted, gets a Copy button, and copies plain text", async () => {
	const html = render(
		"```ts\nconst answer = 42; // ok\n```\n\n```\nplain\n```",
	);
	expect(html).toContain('class="code-block"');
	expect(html).toContain('class="code-copy"');
	expect(html).toContain('<span class="hljs-keyword">const</span>');
	expect(html).toContain('<span class="hljs-comment">// ok</span>');
	// Without a language nothing is guessed.
	expect(html).toContain("<code>plain\n</code>");
	const { codeText } = await import("../src/reply-markdown");
	expect(
		codeText({
			type: "element",
			children: [
				{ type: "element", children: [{ type: "text", value: "const" }] },
				{ type: "text", value: " a = 1;\n" },
			],
		}),
	).toBe("const a = 1;\n");
});

test("thinking and sub-agent text render through the same Markdown", () => {
	const html = renderToStaticMarkup(
		<ReplyMarkdown
			text={"**Plan**\n\n| a | b |\n| - | - |"}
			invoke={async () => true}
		/>,
	);
	expect(html).toContain('<div class="markdown">');
	expect(html).toContain("<strong>Plan</strong>");
	expect(html).toContain("<table>");
});
