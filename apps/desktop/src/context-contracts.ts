export interface ContextEntry {
	name: string;
	path: string;
	scope: "workspace" | "global";
	description?: string;
	disabled?: boolean;
	error?: string;
	warnings?: string[];
}

export interface DesktopContext {
	cwd: string;
	agents: ContextEntry[];
	skills: ContextEntry[];
	rules: ContextEntry[];
}
