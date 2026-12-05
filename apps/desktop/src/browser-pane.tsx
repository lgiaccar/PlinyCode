import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { DesktopIcon } from "./desktop-icon";
import type {
	EmbeddedBrowserCommand,
	EmbeddedBrowserState,
} from "./embedded-browser-contracts";

export function useBrowserPane() {
	const [state, setState] = useState<EmbeddedBrowserState>();
	const [error, setError] = useState("");
	const command = useCallback(async (command: EmbeddedBrowserCommand) => {
		try {
			setError("");
			const result = await window.plinycode.invoke({
				type: "embeddedBrowser",
				command,
			});
			if (result.embeddedBrowser) setState(result.embeddedBrowser);
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
		}
	}, []);
	useEffect(() => {
		const unsubscribe = window.plinycode.subscribeBrowser(setState);
		void command({ operation: "status" });
		return unsubscribe;
	}, [command]);
	return { state, error, command };
}

export function BrowserPane({
	browser,
	covered,
	owner,
}: {
	browser: ReturnType<typeof useBrowserPane>;
	covered: boolean;
	owner?: string;
}) {
	const { state, command, error } = browser;
	const [address, setAddress] = useState("");
	const minWidth = 300;
	const [preferredWidth, setPreferredWidth] = useState(520);
	const [maxWidth, setMaxWidth] = useState(520);
	const width = Math.min(maxWidth, Math.max(minWidth, preferredWidth));
	const pane = useRef<HTMLElement>(null);
	const dragStart = useRef<{ x: number; width: number }>();
	const [dragging, setDragging] = useState(false);
	const viewport = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!state?.visible) return;
		const app = pane.current?.parentElement;
		const sidebar = app?.querySelector(".sidebar");
		if (!app || !sidebar) return;
		const measure = () => {
			// Leave room for chat while accounting for the actual navigation width.
			const available = app.clientWidth - sidebar.getBoundingClientRect().width;
			setMaxWidth(
				Math.max(minWidth, Math.min(1000, Math.floor(available - 400))),
			);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(app);
		observer.observe(sidebar);
		return () => observer.disconnect();
	}, [state?.visible]);
	useEffect(() => {
		setAddress(state?.url ?? "");
	}, [state?.url]);
	useEffect(() => {
		const element = viewport.current;
		const update = () => {
			const rect = element?.getBoundingClientRect();
			void window.plinycode
				.invoke({
					type: "embeddedBrowser",
					command: {
						operation: "bounds",
						x: rect?.x ?? 0,
						y: rect?.y ?? 0,
						width: rect?.width ?? 0,
						height: rect?.height ?? 0,
						visible: !!state?.visible && !covered && !dragging,
					},
				})
				.catch(() => {});
		};
		const observer = new ResizeObserver(update);
		if (element) observer.observe(element);
		window.addEventListener("resize", update);
		update();
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", update);
		};
	}, [state?.visible, covered, dragging]);
	if (!state?.visible) return null;
	return (
		<aside
			ref={pane}
			className="browser-pane"
			aria-label="Browser"
			style={{ width }}
		>
			<hr
				className="browser-divider"
				tabIndex={0}
				aria-label="Resize browser pane"
				aria-controls="desktop-browser-page"
				aria-orientation="vertical"
				aria-valuemin={minWidth}
				aria-valuemax={maxWidth}
				aria-valuenow={width}
				aria-valuetext={`${width} pixels wide`}
				title="Resize browser pane · Left or Right arrow"
				onPointerDown={(event) => {
					if (event.button !== 0 || !event.isPrimary) return;
					event.currentTarget.focus();
					event.currentTarget.setPointerCapture(event.pointerId);
					dragStart.current = { x: event.clientX, width };
					setDragging(true);
				}}
				onPointerMove={(event) => {
					if (
						!dragStart.current ||
						!event.currentTarget.hasPointerCapture(event.pointerId)
					)
						return;
					const next =
						dragStart.current.width + dragStart.current.x - event.clientX;
					setPreferredWidth(
						Math.min(maxWidth, Math.max(minWidth, Math.round(next))),
					);
				}}
				onLostPointerCapture={() => {
					dragStart.current = undefined;
					setDragging(false);
				}}
				onKeyDown={(event) => {
					let next: number;
					switch (event.key) {
						case "ArrowLeft":
							next = width + 20;
							break;
						case "ArrowRight":
							next = width - 20;
							break;
						case "Home":
							next = minWidth;
							break;
						case "End":
							next = maxWidth;
							break;
						default:
							return;
					}
					event.preventDefault();
					setPreferredWidth(Math.min(maxWidth, Math.max(minWidth, next)));
				}}
			/>
			<div className="browser-heading">
				<strong title={state.title}>{state.title || "Browser"}</strong>
				<button
					type="button"
					aria-label="Close browser"
					title="Close browser"
					onClick={() => command({ operation: "show", visible: false })}
				>
					<DesktopIcon name="x" />
				</button>
			</div>
			<form
				className="browser-navigation"
				onSubmit={(event) => {
					event.preventDefault();
					const value = address.trim();
					void command({
						operation: "navigate",
						url: /^https?:\/\//i.test(value) ? value : `https://${value}`,
					});
				}}
			>
				<button
					type="button"
					aria-label="Browser back"
					title="Back"
					disabled={!state.canGoBack}
					onClick={() => command({ operation: "back" })}
				>
					<DesktopIcon name="arrow-left" />
				</button>
				<button
					type="button"
					aria-label="Browser forward"
					title="Forward"
					disabled={!state.canGoForward}
					onClick={() => command({ operation: "forward" })}
				>
					<DesktopIcon name="arrow-right" />
				</button>
				<button
					type="button"
					aria-label={state.loading ? "Stop loading browser" : "Reload browser"}
					title={state.loading ? "Stop loading" : "Reload"}
					onClick={() =>
						command({ operation: state.loading ? "stop" : "reload" })
					}
				>
					<DesktopIcon name={state.loading ? "square" : "rotate-cw"} />
				</button>
				<input
					aria-label="Browser address"
					placeholder="https://example.com"
					value={address}
					onChange={(event) => setAddress(event.target.value)}
				/>
				<button type="submit">Go</button>
			</form>
			<div className="browser-controls">
				<output>
					{state.manual
						? "You have control"
						: owner
							? `Agent: ${owner}`
							: "Ready for agent"}
				</output>
				<button
					type="button"
					onClick={() =>
						command({ operation: state.manual ? "resume" : "takeover" })
					}
				>
					{state.manual ? "Allow agent" : "Take control"}
				</button>
			</div>
			{(error || state.error) && (
				<div className="browser-error" role="alert">
					{error || state.error}
				</div>
			)}
			<div
				className="browser-viewport"
				id="desktop-browser-page"
				ref={viewport}
			>
				{!state.url && (
					<p>
						Open a website here, or ask PlinyCode to browse.
						<br />
						This browser has its own session.
					</p>
				)}
			</div>
		</aside>
	);
}
