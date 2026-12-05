import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessage } from "../src/chat-message";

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
