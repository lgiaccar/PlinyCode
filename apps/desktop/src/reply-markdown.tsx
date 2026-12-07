import { useState } from "react";
import Markdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import type { Action } from "./contracts";
import { webLink } from "./links";

type Node = { type?: string; value?: string; children?: Node[] };

/** The plain text of a rendered code block, without highlighting markup. */
export function codeText(node: Node | undefined): string {
	if (!node) return "";
	if (node.type === "text") return node.value ?? "";
	return (node.children ?? []).map(codeText).join("");
}

function CodeBlock({
	node,
	children,
	invoke,
}: {
	node?: Node;
	children?: React.ReactNode;
	invoke: (action: Action) => Promise<boolean>;
}) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="code-block">
			<button
				type="button"
				className="code-copy"
				title="Copy this code"
				onClick={async () => {
					const text = codeText(node).replace(/\n$/, "");
					if (await invoke({ type: "copyText", text })) {
						setCopied(true);
						setTimeout(() => setCopied(false), 1500);
					}
				}}
			>
				{copied ? "Copied" : "Copy"}
			</button>
			<pre>{children}</pre>
		</div>
	);
}

/**
 * GitHub-flavored Markdown for model output: replies, thinking and sub-agent
 * text. Fenced code with a language is highlighted and gets its own Copy
 * button. Raw HTML is not rendered; web links open in the system browser.
 */
export function ReplyMarkdown({
	text,
	invoke,
}: {
	text: string;
	invoke: (action: Action) => Promise<boolean>;
}) {
	return (
		<div className="markdown">
			<Markdown
				remarkPlugins={[remarkGfm]}
				rehypePlugins={[[rehypeHighlight, { detect: false }]]}
				components={{
					a: ({ href, children }) =>
						webLink(href ?? "") ? (
							<a
								href={href}
								title={href}
								onClick={(event) => {
									event.preventDefault();
									void invoke({ type: "openLink", url: href ?? "" });
								}}
							>
								{children}
							</a>
						) : (
							<span>{children}</span>
						),
					img: ({ alt }) => <span>[Image: {alt}]</span>,
					pre: ({ node, children }) => (
						<CodeBlock node={node as Node} invoke={invoke}>
							{children}
						</CodeBlock>
					),
				}}
			>
				{text}
			</Markdown>
		</div>
	);
}
