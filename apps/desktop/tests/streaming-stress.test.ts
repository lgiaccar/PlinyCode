import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TaskManager } from "../src/manager";
import { DesktopStore } from "../src/store";

test("eight concurrent workers retain 16000 streamed chunks across completion, crashes and reopen", async () => {
	const scratch = resolve(import.meta.dir, "../../../ai_output");
	await mkdir(scratch, { recursive: true });
	const directory = await mkdtemp(join(scratch, "desktop-stream-stress-"));
	const worker = join(directory, "worker.js");
	await writeFile(
		worker,
		`
import { createInterface } from 'node:readline';
const send = event => process.stdout.write(JSON.stringify(event)+'\\n');
createInterface({input:process.stdin}).once('line', async line => {
 const {input} = JSON.parse(line);
 send({type:'ready'});
 for (let i=0;i<2000;i++) {
  send({type:'text',text:input.prompt+':'+i+' 🌍\\n'});
  if (i%200===0) {
   send({type:'subagent',id:'child',text:'progress '+i+'\\n'});
   await new Promise(resolve=>setTimeout(resolve,2));
  }
 }
 if (input.prompt.startsWith('crash')) process.exitCode=1;
 else send({type:'done',status:'completed'});
 process.stdin.destroy();
});
`,
	);
	const store = new DesktopStore(join(directory, "state.json"));
	const manager = new TaskManager(
		store,
		directory,
		process.execPath,
		worker,
		() => {},
		async () => "fixture",
	);
	try {
		const tasks = [];
		for (let i = 0; i < 8; i++) {
			const path = join(directory, `folder-${i}`);
			await mkdir(path);
			const project = await manager.addProject(path);
			tasks.push(manager.createTask(project.id, false));
		}
		const started = performance.now();
		for (const [i, task] of tasks.entries()) {
			manager.send(task.id, `${i % 2 ? "crash" : "complete"}-${i}`);
			if (i % 2) manager.send(task.id, "must not replay", false, "queue");
		}
		const deadline = Date.now() + 45000;
		while (manager.running.size) {
			if (Date.now() > deadline)
				throw new Error("Streaming burst failed to drain");
			await Bun.sleep(20);
		}
		await manager.close();
		const reopened = new DesktopStore(store.file);
		for (const [i, task] of tasks.entries()) {
			const saved = reopened.state.tasks.find((entry) => entry.id === task.id);
			if (!saved) throw new Error("Streamed task was not persisted");
			expect(saved.status).toBe(i % 2 ? "failed" : "completed");
			expect(
				saved.messages.filter((entry) => entry.role === "user"),
			).toHaveLength(1);
			expect(
				saved.messages.find((entry) => entry.role === "assistant")?.text,
			).toBe(
				Array.from(
					{ length: 2000 },
					(_, index) => `${i % 2 ? "crash" : "complete"}-${i}:${index} 🌍\n`,
				).join(""),
			);
			expect(saved.subagents?.[0].status).toBe("interrupted");
			if (i % 2) expect(saved.pendingMessages?.[0].status).toBe("held");
		}
		console.log(
			`Stream stress: 16000 chunks, 8 workers, ${Math.round(performance.now() - started)} ms`,
		);
	} finally {
		await manager.close();
	}
}, 90000);
