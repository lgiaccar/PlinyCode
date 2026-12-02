import { isAbsolute, relative, resolve, sep } from "node:path";

// Workspace keys follow a file into a task worktree. Global keys identify the original file.
export function contextPath(cwd: string, file: string) {
	const child = relative(cwd, file);
	const workspace =
		!!child &&
		child !== ".." &&
		!child.startsWith(`..${sep}`) &&
		!isAbsolute(child);
	const path = workspace ? child : resolve(file);
	return {
		scope: workspace ? ("workspace" as const) : ("global" as const),
		key: process.platform === "win32" ? path.toLowerCase() : path,
	};
}
