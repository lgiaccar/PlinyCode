import { type RefObject, useEffect, useRef, useState } from "react";
import { findInText } from "./chat-search";

/**
 * Find in the open chat. Matches are painted with the CSS Custom Highlight
 * API, so the conversation's DOM (and React) is never modified. The bar
 * re-searches when the conversation changes, for example while a reply streams.
 */
export function FindBar({
	container,
	version,
	onClose,
}: {
	container: RefObject<HTMLElement | null>;
	/** Changes whenever the conversation's content may have changed. */
	version: unknown;
	onClose: () => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState("");
	const [ranges, setRanges] = useState<Range[]>([]);
	const [current, setCurrent] = useState(0);
	useEffect(() => input.current?.focus(), []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: version signals new conversation content.
	useEffect(() => {
		const root = container.current;
		if (!root || !query) {
			setRanges([]);
			return;
		}
		const nodes: Text[] = [];
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode())
			nodes.push(node as Text);
		setRanges(
			findInText(nodes, query).map(({ node, start, end }) => {
				const range = document.createRange();
				range.setStart(node, start);
				range.setEnd(node, end);
				return range;
			}),
		);
	}, [query, version, container]);
	useEffect(() => {
		setCurrent((index) => (index < ranges.length ? index : 0));
	}, [ranges]);
	useEffect(() => {
		const highlights = (
			CSS as unknown as {
				highlights?: Map<string, unknown>;
			}
		).highlights;
		const Highlight = (
			globalThis as unknown as {
				Highlight?: new (...ranges: Range[]) => unknown;
			}
		).Highlight;
		if (!highlights || !Highlight) return;
		highlights.set("find-match", new Highlight(...ranges));
		const active = ranges[current];
		if (active) {
			highlights.set("find-current", new Highlight(active));
			active.startContainer.parentElement?.scrollIntoView({
				block: "center",
			});
		} else highlights.delete("find-current");
		return () => {
			highlights.delete("find-match");
			highlights.delete("find-current");
		};
	}, [ranges, current]);
	function step(by: 1 | -1) {
		if (ranges.length)
			setCurrent((index) => (index + by + ranges.length) % ranges.length);
	}
	return (
		<search className="find-bar" aria-label="Find in chat">
			<input
				ref={input}
				type="search"
				placeholder="Find in chat"
				aria-label="Find in chat"
				value={query}
				onChange={(event) => {
					setQuery(event.target.value);
					setCurrent(0);
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						step(event.shiftKey ? -1 : 1);
					}
					if (event.key === "Escape") {
						event.preventDefault();
						onClose();
					}
				}}
			/>
			<output aria-live="polite">
				{query
					? ranges.length
						? `${current + 1} of ${ranges.length}`
						: "No matches"
					: ""}
			</output>
			<button
				type="button"
				title="Previous match (Shift+Enter)"
				aria-label="Previous match"
				disabled={!ranges.length}
				onClick={() => step(-1)}
			>
				↑
			</button>
			<button
				type="button"
				title="Next match (Enter)"
				aria-label="Next match"
				disabled={!ranges.length}
				onClick={() => step(1)}
			>
				↓
			</button>
			<button
				type="button"
				title="Close (Escape)"
				aria-label="Close find"
				onClick={onClose}
			>
				×
			</button>
		</search>
	);
}
