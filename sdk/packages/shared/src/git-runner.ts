import { spawn } from "node:child_process";

// `git status` in a tree with a huge number of changes; what is read past this is dropped.
const MAX_STDOUT_CHARS = 4 * 1024 * 1024;

export interface GitRunResult {
	/** What the command printed before it ended or was stopped. */
	stdout: string;
	/** Undefined when git could not be started or was stopped at the time limit. */
	exitCode?: number;
	/** The command was stopped at the time limit; `stdout` holds what had arrived. */
	timedOut?: boolean;
}

/** Runs `git <args>` in `cwd`. Resolves (never rejects) once the command ends or `signal` aborts. */
export type GitRunner = (
	args: readonly string[],
	options: { cwd: string; signal: AbortSignal },
) => Promise<GitRunResult>;

export const runGit: GitRunner = (args, { cwd, signal }) =>
	new Promise<GitRunResult>((resolve) => {
		if (signal.aborted) {
			resolve({ stdout: "", timedOut: true });
			return;
		}

		let stdout = "";
		let settled = false;
		let onAbort: (() => void) | undefined;
		const finish = (result: GitRunResult) => {
			if (settled) {
				return;
			}
			settled = true;
			if (onAbort) {
				signal.removeEventListener("abort", onAbort);
			}
			resolve(result);
		};

		try {
			// Nothing here may wait on a person or on another git process: no
			// pager, no credential prompt, no stdin, and no index refresh lock
			// that a concurrent `git status` in the user's terminal would fight.
			const child = spawn("git", ["--no-pager", ...args], {
				cwd,
				env: {
					...process.env,
					GIT_OPTIONAL_LOCKS: "0",
					GIT_PAGER: "cat",
					PAGER: "cat",
					GIT_TERMINAL_PROMPT: "0",
				},
				stdio: ["ignore", "pipe", "ignore"],
				windowsHide: true,
			});
			onAbort = () => {
				child.kill();
				finish({ stdout, timedOut: true });
			};
			signal.addEventListener("abort", onAbort, { once: true });
			child.stdout.setEncoding("utf8");
			child.stdout.on("data", (chunk: string) => {
				if (stdout.length < MAX_STDOUT_CHARS) {
					stdout += chunk;
				}
			});
			// git is not installed, or cwd no longer exists.
			child.on("error", () => finish({ stdout }));
			child.on("close", (code) =>
				finish({ stdout, exitCode: code ?? undefined }),
			);
		} catch {
			finish({ stdout });
		}
	});
