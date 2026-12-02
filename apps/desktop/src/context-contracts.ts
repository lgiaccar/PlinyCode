export interface ContextEntry {
	name: string;
	path: string;
	scope: "workspace" | "global";
	description?: string;
	disabled?: boolean;
	error?: string;
	warnings?: string[];
}

export const contextKinds = ["agents", "skills", "rules"] as const;
export type ContextKind = (typeof contextKinds)[number];
export type ContextOverrides = Partial<
	Record<ContextKind, Record<string, boolean>>
>;
export interface ContextPreferences {
	workspace?: ContextOverrides;
	global?: ContextOverrides;
}

export interface DesktopContext {
	cwd: string;
	agents: ContextEntry[];
	skills: ContextEntry[];
	rules: ContextEntry[];
}
