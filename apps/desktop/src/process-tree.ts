import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";

/** Kills a child process and every process it started. */
export function stopTree(child: ChildProcessWithoutNullStreams): Promise<void> {
	return new Promise((accept) => {
		if (!child.pid || child.exitCode !== null || child.signalCode !== null)
			return accept();
		if (process.platform === "win32") {
			const kill = spawn(
				"taskkill.exe",
				["/PID", String(child.pid), "/T", "/F"],
				{ windowsHide: true, stdio: "ignore" },
			);
			kill.once("error", () => {
				child.kill();
				accept();
			});
			kill.once("close", () => accept());
		} else {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				child.kill("SIGKILL");
			}
			accept();
		}
	});
}
