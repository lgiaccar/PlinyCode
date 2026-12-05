import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, resolve, sep } from "node:path";
import type { Project, Task } from "./contracts";

export function git(
	cwd: string,
	args: string[],
	signal?: AbortSignal,
	timeout = 120_000,
): Promise<string> {
	return gitOutput(cwd, args, { signal, timeout }).then((output) =>
		output.trim(),
	);
}

/** Preserve Git's NUL-delimited paths and whitespace in patch lines. */
export function gitOutput(
	cwd: string,
	args: string[],
	{
		signal,
		timeout = 120_000,
		maxBuffer = 4 * 1024 * 1024,
	}: {
		signal?: AbortSignal;
		timeout?: number;
		maxBuffer?: number;
	} = {},
): Promise<string> {
	return new Promise((accept, reject) =>
		execFile(
			"git",
			process.platform === "win32"
				? ["-c", "core.longpaths=true", ...args]
				: args,
			{
				cwd,
				windowsHide: true,
				timeout,
				maxBuffer,
				signal,
				env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
			},
			(error, stdout, stderr) =>
				error
					? reject(
							Object.assign(new Error(stderr.trim() || error.message), {
								code: error.code,
							}),
						)
					: accept(stdout),
		).stdin?.end(),
	);
}
export async function isGit(path: string) {
	return (
		(await git(path, ["rev-parse", "--is-inside-work-tree"]).catch(
			() => "",
		)) === "true"
	);
}
export function overlaps(a: string, b: string) {
	const normalize = (p: string) => {
		const full = resolve(p);
		return process.platform === "win32" ? full.toLowerCase() : full;
	};
	const left = normalize(a),
		right = normalize(b);
	return (
		left === right ||
		left.startsWith(right.endsWith(sep) ? right : right + sep) ||
		right.startsWith(left.endsWith(sep) ? left : left + sep)
	);
}
const preparing = new Map<string, Promise<unknown>>();
export async function prepareWorktree(
	project: Project,
	task: Task,
	data: string,
	cached: boolean,
	signal: AbortSignal,
) {
	const root = await git(
		project.path,
		["rev-parse", "--show-toplevel"],
		signal,
	);
	const previous = preparing.get(root) ?? Promise.resolve();
	const operation = previous
		.catch(() => {})
		.then(async () => {
			signal.throwIfAborted();
			let base = project.base;
			const discoverDefault = !base && !cached;
			let commit: string;
			if (project.worktreeSource === "local") {
				if (!base)
					base = await git(
						root,
						["symbolic-ref", "--quiet", "--short", "HEAD"],
						signal,
					).catch(() => "");
				signal.throwIfAborted();
				if (!base)
					throw new Error(
						"Select a local worktree base branch in project settings, or check out a local branch first.",
					);
				await git(root, ["check-ref-format", "--branch", base], signal);
				try {
					commit = await git(
						root,
						["rev-parse", "--verify", `refs/heads/${base}^{commit}`],
						signal,
					);
				} catch {
					signal.throwIfAborted();
					throw new Error(
						`Local branch "${base}" has no commit. Make an initial commit or select an existing local branch in project settings.`,
					);
				}
			} else {
				const remotes = (await git(root, ["remote"], signal)).split(/\r?\n/);
				if (!remotes.includes(project.remote))
					throw new Error(
						`Git remote "${project.remote}" is not configured for this project. Choose Local branch in project settings to work locally, or configure a remote.`,
					);
				if (!base) {
					if (cached)
						base = (
							await git(
								root,
								["symbolic-ref", `refs/remotes/${project.remote}/HEAD`],
								signal,
							)
						).replace(`refs/remotes/${project.remote}/`, "");
					else {
						const head = await git(
							root,
							["ls-remote", "--symref", project.remote, "HEAD"],
							signal,
						);
						base =
							/^ref: refs\/heads\/(.+)\s+HEAD$/m.exec(head)?.[1]?.trim() ?? "";
					}
				}
				if (!base)
					throw new Error(
						"Could not discover the remote default branch. Set a worktree base in project settings.",
					);
				await git(root, ["check-ref-format", "--branch", base], signal);
				if (!cached)
					await git(
						root,
						[
							"fetch",
							"--no-tags",
							project.remote,
							`+refs/heads/${base}:refs/remotes/${project.remote}/${base}`,
						],
						signal,
					);
				commit = await git(
					root,
					[
						"rev-parse",
						"--verify",
						`refs/remotes/${project.remote}/${base}^{commit}`,
					],
					signal,
				);
				if (discoverDefault)
					await git(
						root,
						[
							"symbolic-ref",
							`refs/remotes/${project.remote}/HEAD`,
							`refs/remotes/${project.remote}/${base}`,
						],
						signal,
					);
			}
			const username =
				userInfo()
					.username.toLowerCase()
					.replace(/[^a-z0-9_-]/g, "-") || "plinycode";
			let suffix = task.id.slice(0, 8);
			let branch = `${username}/desktop-${suffix}`;
			// A failed checkout can leave its branch or partial worktree behind.
			// Use a fresh destination on retry so any existing work is preserved.
			if (await git(root, ["branch", "--list", branch], signal)) {
				const retry = randomUUID().slice(0, 8);
				suffix += `-${retry}`;
				branch += `-${retry}`;
			}
			const folder = join(
				data,
				"worktrees",
				createHash("sha256").update(root).digest("hex").slice(0, 12),
				suffix,
			);
			await mkdir(resolve(folder, ".."), { recursive: true });
			await git(
				root,
				["worktree", "add", "--quiet", "-b", branch, folder, commit],
				signal,
				0, // A large checkout can take minutes. The task's Stop control still cancels it.
			);
			return {
				cwd: await realpath(folder),
				branch,
				baseCommit: commit,
				baseBranch: base,
			};
		});
	preparing.set(root, operation);
	try {
		return await operation;
	} finally {
		if (preparing.get(root) === operation) preparing.delete(root);
	}
}
