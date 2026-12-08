import type { NextPromptResult } from "@plinycode/shared";
import { z } from "zod";
import type { BrowserAction, BrowserStatus } from "./browser-contracts";
import {
	type ContextOverrides,
	type ContextPreferences,
	contextKinds,
	type DesktopContext,
} from "./context-contracts";
import type { UpdateStatus } from "./desktop-update";
import {
	type EmbeddedBrowserState,
	embeddedBrowserCommandSchema,
} from "./embedded-browser-contracts";
import {
	type ConnectedMcpServer,
	type McpServer,
	mcpSecretsSchema,
	mcpServerSchema,
} from "./mcp-contracts";
import { type DesktopMemory, memoryActions } from "./memory-contracts";
import {
	type PrCreate,
	type PrPreview,
	type PrRepository,
	type PullRequest,
	prCreateSchema,
	prRepositorySchema,
} from "./pr-contracts";
import type { ChangeFolder, FilePreview } from "./review-contracts";
import {
	type DesktopModelCatalog,
	routerOrdersSchema,
} from "./router-contracts";

/** Longest draft or prompt the renderer may send; long pastes still count in full. */
export const maxPromptLength = 200_000;

export const maxDraftFiles = 256;
export const draftFilesSchema = z
	.array(z.string().min(1).max(32767))
	.max(maxDraftFiles)
	.refine((files) => JSON.stringify(files, null, 2).length <= maxPromptLength);
export const savedDraftSchema = z.object({
	text: z.string().max(maxPromptLength),
	revision: z.number().int().nonnegative(),
	files: draftFilesSchema.optional(),
});
export type SavedDraft = z.infer<typeof savedDraftSchema>;

export const permissionsSchema = z.object({
	read: z.boolean(),
	edit: z.boolean(),
	commands: z.boolean(),
	web: z.boolean(),
	mcp: z.boolean(),
	subagents: z.boolean(),
});
export type Permissions = z.infer<typeof permissionsSchema>;
export const defaultPermissions: Permissions = {
	read: true,
	edit: false,
	commands: false,
	web: false,
	mcp: false,
	subagents: false,
};
export const settingsSchema = z.object({
	routerOrders: routerOrdersSchema.optional(),
	autoCheckUpdates: z.boolean().default(true),
	alwaysHideThinking: z.boolean().default(false),
	notifyTasks: z.boolean().default(true),
	memoryEnabled: z.boolean().default(true),
	permissions: permissionsSchema,
	model: z.string().min(1).max(200),
	subagents: z.object({
		maxConcurrent: z.number().int().min(1).max(6),
		maxDepth: z.number().int().min(1).max(2),
	}),
});
export type Settings = z.infer<typeof settingsSchema>;
export interface Project {
	/** Removed from active projects; retained to keep saved chats usable. */
	archived?: boolean;
	/** Ordered workspace roots; legacy projects use path as their only root. */
	folders?: string[];
	prRepository?: PrRepository;
	hasPrToken?: boolean;
	id: string;
	name: string;
	path: string;
	git: boolean;
	base: string;
	target: string;
	remote: string;
	worktreeSource?: "remote" | "local";
}
export interface Message {
	id: string;
	role: "user" | "assistant" | "thinking" | "activity";
	activityKind?: "tool" | "route" | "error";
	text: string;
	at: number;
}
export type TaskStatus =
	| "idle"
	| "preparing"
	| "queued"
	| "running"
	| "needs_input"
	| "completed"
	| "failed"
	| "cancelled"
	| "interrupted";
export interface PendingMessage {
	id: string;
	text: string;
	delivery: "queue" | "steer";
	status: "queued" | "sending" | "held";
}
export interface TaskInput {
	id: string;
	kind: "approval" | "question";
	text: string;
	choices?: string[];
}
export interface Task {
	/** Original repository settings when a project changes its primary folder. */
	sourceProject?: Project;
	/** Loader-unique agent name, portable between a project and its worktree. */
	agent?: string;
	loadedContext?: DesktopContext;
	/** Snapshot at creation: changing a project never retargets an existing chat. */
	folders?: string[];
	pendingMessages?: PendingMessage[];
	engineSessionId?: string;
	pullRequest?: PullRequest;
	subagents?: Subagent[];
	id: string;
	projectId: string;
	title: string;
	/** Preserve an explicit title when the first prompt is sent or restarted. */
	titleEdited?: boolean;
	model: string;
	permissions: Permissions;
	status: TaskStatus;
	messages: Message[];
	createdAt: number;
	updatedAt: number;
	worktree: boolean;
	cwd?: string;
	branch?: string;
	baseCommit?: string;
	baseBranch?: string;
	error?: string;
	input?: TaskInput;
}
export interface Subagent {
	id: string;
	status: "running" | "completed" | "failed" | "interrupted";
	text: string;
	tool?: string;
	inputTokens?: number;
	outputTokens?: number;
}
export interface State {
	globalContext?: ContextOverrides;
	workspaceContexts?: Record<string, ContextOverrides>;
	version: 1;
	projects: Project[];
	tasks: Task[];
	settings: Settings;
	mcpServers?: McpServer[];
	commands?: BackgroundCommand[];
}
export interface BackgroundCommand {
	id: string;
	taskId: string;
	command: string;
	cwd: string;
	status: "running" | "completed" | "failed" | "stopped" | "interrupted";
	output: string;
	exitCode?: number;
	startedAt: number;
}
export const freshState = (): State => ({
	version: 1,
	projects: [],
	tasks: [],
	settings: {
		autoCheckUpdates: true,
		alwaysHideThinking: false,
		notifyTasks: true,
		memoryEnabled: true,
		permissions: { ...defaultPermissions },
		model: "pliny/auto-free",
		subagents: { maxConcurrent: 3, maxDepth: 1 },
	},
});
export const active = (task: Task) =>
	["preparing", "queued", "running", "needs_input"].includes(task.status);
export function nextPromptTurn(task: Task) {
	for (let i = task.messages.length - 1; i >= 0; i--) {
		const message = task.messages[i];
		if (message.role === "user") return { id: message.id, completed: false };
		if (
			task.status === "completed" &&
			message.role === "assistant" &&
			message.text.trim()
		)
			return { id: message.id, completed: true };
	}
	return { id: task.id, completed: false };
}
export const maxTaskTitleLength = 200;
export const actionSchema = z.discriminatedUnion("type", [
	...memoryActions,
	z.object({
		type: z.literal("setContextEnabled"),
		id: z.string().uuid(),
		kind: z.enum(contextKinds),
		path: z.string().min(1).max(32768).optional(),
		enabled: z.boolean(),
	}),
	z.object({ type: z.literal("loadContext"), id: z.string().uuid() }),
	z.object({
		type: z.literal("selectAgent"),
		id: z.string().uuid(),
		agent: z.string().min(1).max(500).optional(),
	}),
	z.object({ type: z.literal("openLink"), url: z.string().max(8192) }),
	z.object({ type: z.literal("loadDrafts") }),
	z.object({ type: z.literal("exportMarkdown"), id: z.string().uuid() }),
	savedDraftSchema.extend({
		type: z.literal("saveDraft"),
		id: z.string().uuid(),
	}),
	z.object({
		type: z.literal("removePending"),
		id: z.string().uuid(),
		messageId: z.string().uuid(),
	}),
	z.object({
		type: z.literal("embeddedBrowser"),
		command: embeddedBrowserCommandSchema,
	}),
	z.object({
		type: z.literal("suggestNextPrompt"),
		force: z.boolean().optional(),
		id: z.string().uuid(),
		messageId: z.string().uuid(),
	}),
	z.object({
		type: z.literal("copyText"),
		text: z.string().max(2_000_000),
	}),
	z.object({
		type: z.literal("copyMessage"),
		id: z.string().uuid(),
		messageId: z.string().uuid(),
	}),
	z.object({
		type: z.literal("restartFrom"),
		id: z.string().uuid(),
		messageId: z.string().uuid(),
		prompt: z.string().trim().min(1).max(maxPromptLength),
	}),
	z.object({ type: z.literal("updateStatus") }),
	z.object({ type: z.literal("updateCheck") }),
	z.object({ type: z.literal("updateDownload") }),
	z.object({ type: z.literal("updateInstall") }),
	z.object({
		type: z.literal("browserPair"),
		extensionId: z.string().regex(/^[a-p]{32}$/),
	}),
	z.object({ type: z.literal("browserStatus") }),
	z.object({ type: z.literal("browserDisconnect") }),
	z.object({ type: z.literal("browserExtensionFolder") }),
	z.object({
		type: z.literal("savePrRepository"),
		id: z.string().uuid(),
		repository: prRepositorySchema,
		token: z.string().trim().min(1).max(10_000).optional(),
	}),
	z.object({ type: z.literal("prPreview"), id: z.string().uuid() }),
	z.object({ type: z.literal("prRefresh"), id: z.string().uuid() }),
	z.object({
		type: z.literal("prCreate"),
		id: z.string().uuid(),
		input: prCreateSchema,
	}),
	z.object({ type: z.literal("prOpen"), id: z.string().uuid() }),
	z.object({ type: z.literal("snapshot") }),
	z.object({ type: z.literal("models") }),
	z.object({ type: z.literal("attachFiles") }),
	z.object({
		type: z.literal("savePastedImage"),
		mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
		// Base64 of at most 5 MB of image data.
		data: z.string().min(1).max(7_000_000),
	}),
	z.object({
		type: z.literal("imagePreview"),
		path: z.string().min(1).max(32768),
	}),
	z.object({
		type: z.literal("stopCommand"),
		id: z.string().uuid(),
		commandId: z.string().uuid(),
	}),
	z.object({
		type: z.literal("saveMcp"),
		server: mcpServerSchema,
		secrets: mcpSecretsSchema.optional(),
	}),
	z.object({ type: z.literal("removeMcp"), id: z.string().uuid() }),
	z.object({ type: z.literal("testMcp"), id: z.string().uuid() }),
	z.object({ type: z.literal("addProject") }),
	z.object({
		type: z.literal("createProject"),
		name: z.string().trim().min(1).max(200),
		folders: z.array(z.string().min(1).max(8192)).min(1).max(32),
	}),
	z.object({
		type: z.literal("deleteProject"),
		id: z.string().uuid(),
		deleteChats: z.boolean().default(false),
	}),
	z.object({ type: z.literal("restoreProject"), id: z.string().uuid() }),
	z.object({ type: z.literal("pickProjectFolders") }),
	z.object({
		type: z.literal("projectSettings"),
		id: z.string().uuid(),
		name: z.string().trim().min(1).max(200).optional(),
		folders: z.array(z.string().min(1).max(8192)).min(1).max(32).optional(),
		worktreeSource: z.enum(["remote", "local"]).default("remote"),
		base: z.string().max(200),
		target: z.string().max(200),
		remote: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
	}),
	z.object({
		type: z.literal("createTask"),
		projectId: z.string().uuid(),
		worktree: z.boolean(),
	}),
	z.object({
		type: z.literal("renameTask"),
		id: z.string().uuid(),
		title: z
			.string()
			.trim()
			.min(1)
			.max(maxTaskTitleLength)
			.regex(/^[^\r\n\u2028\u2029]+$/u),
	}),
	z.object({
		type: z.literal("setWorktree"),
		id: z.string().uuid(),
		worktree: z.boolean(),
	}),
	z.object({
		type: z.literal("configureTask"),
		id: z.string().uuid(),
		permissions: permissionsSchema,
		model: z.string().min(1).max(200),
	}),
	z.object({
		type: z.literal("send"),
		id: z.string().uuid(),
		prompt: z.string().trim().min(1).max(maxPromptLength),
		cached: z.boolean().optional(),
		delivery: z.enum(["queue", "steer"]).optional(),
	}),
	z.object({
		type: z.literal("improvePrompt"),
		prompt: z.string().max(maxPromptLength),
	}),
	z.object({ type: z.literal("cancel"), id: z.string().uuid() }),
	z.object({
		type: z.literal("reply"),
		id: z.string().uuid(),
		inputId: z.string().uuid(),
		value: z.string().max(100_000),
	}),
	z.object({ type: z.literal("settings"), settings: settingsSchema }),
	z.object({
		type: z.literal("saveKey"),
		key: z.string().trim().min(1).max(10_000),
	}),
	z.object({
		type: z.literal("openFolder"),
		id: z.string().uuid(),
		folder: z.string().optional(),
	}),
	z.object({ type: z.literal("diff"), id: z.string().uuid() }),
	z.object({
		type: z.literal("diffFile"),
		id: z.string().uuid(),
		folder: z.number().int().nonnegative(),
		path: z.string().min(1).max(32767),
		untracked: z.boolean(),
		previousPath: z.string().min(1).max(32767).optional(),
	}),
]);
export type Action = Exclude<
	z.infer<typeof actionSchema>,
	{ type: "saveDraft" }
>;
export interface DesktopApi {
	/** Main asks the renderer to open a chat, for example from a notification. */
	subscribeSelect(listener: (taskId: string) => void): () => void;
	saveDraft(id: string, draft: SavedDraft): Promise<void>;
	invoke(action: Action): Promise<{
		state: State;
		context?: DesktopContext;
		memory?: DesktopMemory;
		drafts?: Record<string, SavedDraft>;
		selectedTask?: string;
		diff?: ChangeFolder[];
		filePreview?: FilePreview;
		credentialAvailable?: boolean;
		models?: string[];
		modelCatalog?: DesktopModelCatalog;
		mcpTools?: string[];
		files?: string[];
		/** A data URL for an attached image, when it can be shown. */
		imagePreview?: string;
		browser?: BrowserStatus;
		embeddedBrowser?: EmbeddedBrowserState;
		prPreview?: PrPreview;
		suggestedPrompt?: NextPromptResult;
		improvedPrompt?: { text?: string; error?: string };
		update?: UpdateStatus;
	}>;
	subscribe(listener: (state: State) => void): () => void;
	subscribeUpdates(listener: (state: UpdateStatus) => void): () => void;
	subscribeBrowser(listener: (state: EmbeddedBrowserState) => void): () => void;
}
declare global {
	interface Window {
		plinycode: DesktopApi;
	}
}
export interface RunInput {
	memoryRoot?: string;
	contextPreferences?: ContextPreferences;
	task: Task;
	directory: string;
	prompt: string;
	settings: Settings;
	apiKey: string;
	mcpServers?: ConnectedMcpServer[];
}
export type WorkerEvent =
	| { type: "context"; context: DesktopContext }
	| { type: "ready" }
	| { type: "steering"; id: string; status: "received" | "deferred" }
	| {
			type: "host";
			requestId: string;
			operation: "browser";
			input: BrowserAction;
	  }
	| { type: "host"; requestId: string; operation: "prCreate"; input: PrCreate }
	| {
			type: "host";
			requestId: string;
			operation: "prRefresh" | "prPreview";
			input: Record<string, never>;
	  }
	| {
			type: "subagent";
			id: string;
			status?: Subagent["status"];
			text?: string;
			replace?: boolean;
			tool?: string;
			inputTokens?: number;
			outputTokens?: number;
	  }
	| {
			type: "command";
			requestId: string;
			operation: "start" | "output" | "stop";
			command?: string;
			commandId?: string;
	  }
	| { type: "text" | "thinking"; text: string; start?: boolean }
	| { type: "activity"; text: string; activityKind?: Message["activityKind"] }
	| ({ type: "input" } & TaskInput)
	| {
			type: "done";
			text: string;
			status: "completed" | "failed";
			error?: string;
	  };
