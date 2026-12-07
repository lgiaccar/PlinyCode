import { useEffect, useRef, useState } from "react";
import { searchChats } from "./chat-search";
import { active, type Project, type State, type Task } from "./contracts";
import { DesktopIcon as Icon } from "./desktop-icon";
import { projectFolders } from "./project-folders";
import { UpdateControls } from "./update-controls";

interface Props {
	state: State;
	selected?: string;
	browserVisible: boolean;
	/** Increments when the user asks to search chats (Ctrl+K). */
	searchFocus?: number;
	onSelect: (task: Task) => void;
	onProject: (project: Project | "new") => void;
	onNewChat: (project: Project) => void;
	onRename: (task: Task) => void;
	onSettings: () => void;
	onBrowser: () => void;
}

export function ChatSidebar({
	state,
	selected,
	browserVisible,
	searchFocus = 0,
	onSelect,
	onProject,
	onNewChat,
	onRename,
	onSettings,
	onBrowser,
}: Props) {
	const [expanded, setExpanded] = useState(false);
	const [waitingOnly, setWaitingOnly] = useState(false);
	const toggle = useRef<HTMLButtonElement>(null);
	const searchInput = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState("");
	const found = query.trim() ? searchChats(state.tasks, query) : undefined;
	useEffect(() => {
		if (!searchFocus) return;
		setExpanded(true);
		searchInput.current?.focus();
		searchInput.current?.select();
	}, [searchFocus]);
	const waiting = state.tasks.filter((task) => task.input);
	const runningCommands = (state.commands ?? []).filter(
		(command) => command.status === "running",
	);
	const commandTasks = new Set(
		runningCommands.map((command) => command.taskId),
	);
	useEffect(() => {
		if (!waiting.length) setWaitingOnly(false);
	}, [waiting.length]);
	function openChat(task: Task) {
		setExpanded(false);
		onSelect(task);
	}
	return (
		<aside
			className={`sidebar${expanded ? " sidebar-expanded" : ""}`}
			aria-label="Project navigation"
			onKeyDown={(event) => {
				if (event.key === "Escape" && expanded && toggle.current?.offsetWidth) {
					setExpanded(false);
					toggle.current.focus();
				}
			}}
		>
			<div className="brand">
				<span className="brand-mark" aria-hidden="true">
					P
				</span>
				<div className="brand-name">
					PlinyCode<small>DESKTOP PREVIEW</small>
				</div>
			</div>
			<button
				className="sidebar-toggle"
				type="button"
				ref={toggle}
				aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
				title={expanded ? "Collapse sidebar" : "Expand sidebar"}
				aria-controls="desktop-project-list"
				aria-expanded={expanded}
				onClick={() => setExpanded(!expanded)}
			>
				<Icon name="sidebar" />
				<span>Collapse sidebar</span>
			</button>
			<button
				className="add-project"
				type="button"
				title="Add project"
				aria-label="Add project"
				onClick={() => onProject("new")}
			>
				<Icon name="add" />
				<span>Add project</span>
			</button>
			<button
				className="sidebar-waiting"
				type="button"
				title={`Needs your input (${waiting.length})`}
				aria-label={`Needs your input (${waiting.length})`}
				aria-pressed={waitingOnly}
				disabled={!waiting.length}
				onClick={() => {
					if (waitingOnly) {
						setWaitingOnly(false);
						return;
					}
					if (waiting.length === 1) {
						openChat(waiting[0]);
						return;
					}
					setWaitingOnly(true);
					setExpanded(true);
				}}
			>
				<Icon name="input" />
				<span className="waiting-label">Needs your input</span>
				<strong aria-hidden="true">{waiting.length}</strong>
			</button>
			<search className="sidebar-search">
				<Icon name="search" />
				<input
					ref={searchInput}
					type="search"
					placeholder="Search chats (Ctrl+K)"
					aria-label="Search chats"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Escape" && query) {
							event.stopPropagation();
							setQuery("");
						}
						if (event.key === "Enter" && found?.size) {
							const first = state.tasks.find((task) => found.has(task.id));
							if (first) openChat(first);
						}
					}}
				/>
			</search>
			{found && !found.size && (
				<p className="search-empty">No matching chats</p>
			)}
			<nav
				className="project-list"
				id="desktop-project-list"
				aria-label={waitingOnly ? "Waiting chats" : "Saved chats"}
			>
				{[false, true].map((archived) => {
					const projects = state.projects.filter(
						(project) =>
							!!project.archived === archived &&
							(!waitingOnly ||
								waiting.some((task) => task.projectId === project.id)) &&
							(!found ||
								state.tasks.some(
									(task) => task.projectId === project.id && found.has(task.id),
								)),
					);
					return (
						<div
							key={String(archived)}
							className={archived ? "archived-projects" : "active-projects"}
						>
							{archived && projects.length > 0 && <h3>Archived chats</h3>}
							{projects.map((project) => {
								const folders = projectFolders(project);
								const chats = (waitingOnly ? waiting : state.tasks).filter(
									(chat) =>
										chat.projectId === project.id &&
										(!found || found.has(chat.id)),
								);
								return (
									<section className="project" key={project.id}>
										<div className="project-title">
											<Icon name="folder" />
											<span title={folders.join("\n")}>
												{project.name}
												{folders.length > 1 && ` (${folders.length} folders)`}
											</span>
											<button
												type="button"
												title="Project settings"
												aria-label={`Project settings for ${project.name}`}
												onClick={() => onProject(project)}
											>
												<Icon name="settings" />
											</button>
											{!project.archived && (
												<button
													type="button"
													title={`New chat in ${project.name}`}
													onClick={() => {
														setWaitingOnly(false);
														setExpanded(false);
														onNewChat(project);
													}}
												>
													<Icon name="add" />
												</button>
											)}
										</div>
										{chats.map((chat) => {
											const status = chat.input
												? "needs_input"
												: commandTasks.has(chat.id)
													? "running"
													: chat.status;
											return (
												<div className="chat-row" key={chat.id}>
													<button
														type="button"
														title={chat.title}
														aria-current={
															selected === chat.id ? "page" : undefined
														}
														className={`chat-link ${selected === chat.id ? "selected" : ""}`}
														onClick={() => openChat(chat)}
													>
														{chat.input ? (
															<Icon name="input" />
														) : (
															<span
																aria-hidden="true"
																className={`status-dot ${status}`}
															/>
														)}
														<span className="chat-row-text">
															<span id={`chat-title-${chat.id}`}>
																{chat.title}
															</span>
															{found?.get(chat.id)?.snippet && (
																<small className="search-snippet">
																	{found.get(chat.id)?.snippet}
																</small>
															)}
															{chat.input && (
																<small>
																	{chat.input.kind === "approval"
																		? "Approval needed"
																		: "Answer needed"}
																</small>
															)}
														</span>
													</button>
													<button
														type="button"
														className="rename-chat"
														title="Rename chat"
														aria-label="Rename chat"
														aria-describedby={`chat-title-${chat.id}`}
														onClick={() => onRename(chat)}
													>
														<Icon name="edit" />
													</button>
												</div>
											);
										})}
									</section>
								);
							})}
						</div>
					);
				})}
			</nav>
			<footer>
				<span>
					{state.tasks.filter(active).length} agents · {runningCommands.length}{" "}
					commands
				</span>
				<button
					type="button"
					title="Settings"
					aria-label="Settings"
					onClick={onSettings}
				>
					<Icon name="settings" />
					<span>Settings</span>
				</button>
			</footer>
			<button
				type="button"
				className="browser-toggle"
				aria-pressed={browserVisible}
				aria-label="Browser"
				title="Browser"
				onClick={() => {
					setExpanded(false);
					onBrowser();
				}}
			>
				<Icon name="browser" />
				<span>Browser</span>
			</button>
			<UpdateControls />
		</aside>
	);
}
