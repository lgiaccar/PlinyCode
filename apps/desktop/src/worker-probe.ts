import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { DesktopContext } from "./context-contracts";
import { stopTree } from "./process-tree";

/**
 * Runs probe.js beside the task worker for one request (an MCP connection
 * test or a context load) and returns its first result line. The child is
 * tracked in `probes` while it runs so closing Desktop can stop it.
 */
export async function runProbe<
	T extends { tools?: string[]; context?: DesktopContext },
>(
	runtime: string,
	worker: string,
	probes: Set<ChildProcessWithoutNullStreams>,
	input: object,
	timeout: number,
	label: string,
): Promise<T> {
	const child = spawn(
		runtime,
		["--use-system-ca", join(dirname(worker), "probe.js")],
		{
			windowsHide: true,
			detached: process.platform !== "win32",
			stdio: ["pipe", "pipe", "pipe"],
		},
	);
	probes.add(child);
	const lines = createInterface({ input: child.stdout });
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await new Promise<T>((accept, reject) => {
			timer = setTimeout(
				() => reject(new Error(`${label} timed out.`)),
				timeout,
			);
			child.once("error", () => reject(new Error(`${label} could not start.`)));
			child.once("close", () =>
				reject(new Error(`${label} stopped before completing.`)),
			);
			child.stdin.on("error", () => {});
			child.stderr.resume();
			lines.on("line", (line) => {
				let result: T & { error?: string };
				try {
					result = JSON.parse(line);
				} catch {
					return;
				}
				if (result.error) reject(new Error(result.error));
				else if (result.tools || result.context) accept(result);
			});
			child.stdin.write(`${JSON.stringify(input)}\n`);
		});
	} finally {
		if (timer) clearTimeout(timer);
		await stopTree(child);
		lines.close();
		probes.delete(child);
	}
}
