import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Project, Task } from "./contracts";
import { git, gitOutput, isGit } from "./git";
import { taskFolders } from "./project-folders";
import type {
	ChangeFile,
	ChangeFolder,
	ChangeStatus,
	FilePreview,
} from "./review-contracts";

const previewBytes = 256 * 1024;
const previewLines = 1200;

function reviewFolders(task: Task, project: Project) {
	return task.worktree && !task.cwd ? [] : taskFolders(task, project);
}

async function baseRevision(task: Task, cwd: string) {
	if (task.baseCommit) return task.baseCommit;
	try {
		return await git(cwd, ["rev-parse", "--verify", "HEAD"]);
	} catch {
		// A new repository has an index and worktree before its first commit.
		return git(cwd, ["hash-object", "-t", "tree", "--stdin"]);
	}
}

const diffOptions = [
	"--literal-pathspecs",
	"diff",
	"--relative",
	"--no-color",
	"--no-ext-diff",
	"--no-textconv",
	"--find-renames",
	"--ignore-submodules=none",
];
const untrackedOptions = [
	"--literal-pathspecs",
	"ls-files",
	"-z",
	"--others",
	"--exclude-standard",
];

function paths(output: string) {
	const tokens = output.split("\0");
	if (tokens.at(-1) === "") tokens.pop();
	return tokens;
}

function changeFiles(
	names: string,
	counts: string,
	untracked: string,
): ChangeFile[] {
	const files = new Map<string, ChangeFile>();
	const tokens = paths(names);
	for (let index = 0; index < tokens.length; ) {
		const status = tokens[index++][0] as ChangeStatus;
		const previousPath = status === "R" ? tokens[index++] : undefined;
		const path = tokens[index++];
		files.set(path, { status, path, previousPath });
	}
	const stats = paths(counts);
	for (let index = 0; index < stats.length; ) {
		const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(stats[index++]);
		if (!match) continue;
		let path = match[3];
		if (!path) {
			// A rename supplies both paths in subsequent NUL-delimited fields.
			index++;
			path = stats[index++];
		}
		const file = files.get(path);
		if (file && match[1] !== "-" && match[2] !== "-") {
			file.added = Number(match[1]);
			file.deleted = Number(match[2]);
		}
	}
	const newFiles = paths(untracked).map(
		(path): ChangeFile => ({ path, status: "?" }),
	);
	// A staged deletion and its untracked replacement can share a path.
	return [...files.values(), ...newFiles].sort((a, b) =>
		a.path.localeCompare(b.path),
	);
}

export async function taskChanges(
	task: Task,
	project: Project,
): Promise<ChangeFolder[]> {
	const folders = reviewFolders(task, project);
	return Promise.all(
		folders.map(async (folder) => {
			try {
				if (!(await isGit(folder)))
					return {
						folder,
						files: [],
						message: "Diff review requires a Git repository.",
					};
				const base = await baseRevision(task, folder);
				const [names, counts, untracked] = await Promise.all([
					gitOutput(folder, [
						...diffOptions,
						"--name-status",
						"-z",
						base,
						"--",
						".",
					]),
					gitOutput(folder, [
						...diffOptions,
						"--numstat",
						"-z",
						base,
						"--",
						".",
					]),
					gitOutput(folder, [...untrackedOptions, "--", "."]),
				]);
				return { folder, files: changeFiles(names, counts, untracked) };
			} catch (error) {
				return {
					folder,
					files: [],
					message: `Unable to review this folder: ${error instanceof Error ? error.message : String(error)}`,
				};
			}
		}),
	);
}

function checkedPath(path: string) {
	if (
		isAbsolute(path) ||
		path.includes("\0") ||
		path
			.split("/")
			.some(
				(part) =>
					!part ||
					part === "." ||
					part === ".." ||
					part.toLowerCase() === ".git",
			) ||
		(process.platform === "win32" && /[\\:]/.test(path))
	)
		throw new Error("Choose a changed file inside the task folder.");
}

function boundedPatch(patch: string): FilePreview {
	const lines = patch.split("\n");
	if (lines.length > previewLines) {
		return {
			patch: lines.slice(0, previewLines).join("\n"),
			message: `Showing the first ${previewLines.toLocaleString("en-US")} patch lines.`,
		};
	}
	return { patch };
}

async function previewUntracked(
	folder: string,
	path: string,
): Promise<FilePreview> {
	const root = await realpath(folder);
	const filename = resolve(root, path);
	const target = await realpath(filename);
	const inside = relative(root, target);
	const before = await lstat(filename);
	if (
		!before.isFile() ||
		!inside ||
		inside === ".." ||
		inside.startsWith(`..${sep}`) ||
		isAbsolute(inside) ||
		relative(filename, target) !== ""
	) {
		return {
			message: "Preview is available for regular files inside this folder.",
		};
	}
	const handle = await open(
		filename,
		constants.O_RDONLY |
			(constants.O_NOFOLLOW || 0) |
			(constants.O_NONBLOCK || 0),
	);
	try {
		const stat = await handle.stat();
		if (
			!stat.isFile() ||
			stat.dev !== before.dev ||
			stat.ino !== before.ino ||
			relative(filename, await realpath(filename)) !== ""
		) {
			return {
				message:
					"The file changed while opening. Close and reopen the review to try again.",
			};
		}
		if (stat.size > previewBytes)
			return { message: "This file exceeds the 256 KiB preview limit." };
		const data = Buffer.alloc(previewBytes + 1);
		const { bytesRead } = await handle.read(data, 0, data.length, 0);
		if (bytesRead > previewBytes)
			return { message: "This file exceeds the 256 KiB preview limit." };
		const bytes = data.subarray(0, bytesRead);
		if (bytes.includes(0))
			return { message: "Binary file. A text preview is unavailable." };
		let text: string;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return { message: "This file has no UTF-8 text preview." };
		}
		if (!text) return { message: "Empty file." };
		const lines = text.split("\n");
		if (text.endsWith("\n")) lines.pop();
		return boundedPatch(
			[
				`@@ -0,0 +1,${lines.length} @@`,
				...lines.map((line) => `+${line}`),
			].join("\n"),
		);
	} finally {
		await handle.close();
	}
}

export async function taskFilePreview(
	task: Task,
	project: Project,
	index: number,
	path: string,
	untracked: boolean,
	previousPath?: string,
): Promise<FilePreview> {
	const folder = reviewFolders(task, project)[index];
	if (!folder) throw new Error("Choose a folder belonging to this task.");
	checkedPath(path);
	if (previousPath) checkedPath(previousPath);
	try {
		if (untracked) {
			const listed = await gitOutput(folder, [...untrackedOptions, "--", path]);
			if (paths(listed).includes(path))
				return await previewUntracked(folder, path);
			return {
				message:
					"This file is no longer untracked. Close and reopen the review to see current changes.",
			};
		}
		const base = await baseRevision(task, folder);
		const patch = await gitOutput(
			folder,
			[
				...diffOptions,
				"--no-color",
				"--unified=3",
				"--src-prefix=a/",
				"--dst-prefix=b/",
				"--output-indicator-new=+",
				"--output-indicator-old=-",
				"--output-indicator-context= ",
				base,
				"--",
				...(previousPath ? [previousPath] : []),
				path,
			],
			{ maxBuffer: previewBytes },
		);
		const hunk = patch.search(/^@@ /m);
		if (hunk >= 0) return boundedPatch(patch.slice(hunk).replace(/\n$/, ""));
		if (/^Binary files /m.test(patch))
			return { message: "Binary file. A text preview is unavailable." };
		return { message: patch.trim() || "This file has no remaining changes." };
	} catch (error) {
		if (
			(error as NodeJS.ErrnoException).code ===
			"ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
		)
			return { message: "This patch exceeds the 256 KiB preview limit." };
		return {
			message: `Unable to preview this file: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
}
