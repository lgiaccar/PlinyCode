import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { git } from "../src/git";
import { TaskManager } from "../src/manager";
import { DesktopStore } from "../src/store";

async function fixture() {
	const scratch = resolve(import.meta.dir, "../../../ai_output");
	await mkdir(scratch, { recursive: true });
	const directory = await mkdtemp(join(scratch, "desktop-races-"));
	const worker = join(directory, "worker.js");
	await writeFile(
		worker,
		`
import { createInterface } from 'node:readline';
const send = event => process.stdout.write(JSON.stringify(event)+'\\n');
createInterface({input:process.stdin}).on('line', line => {
 const command = JSON.parse(line);
 if (command.type === 'run') send({type:'ready'});
 if (command.type === 'cancel') process.exit(0);
}); setInterval(()=>{},1000);
`,
	);
	const manager = new TaskManager(
		new DesktopStore(join(directory, "state.json")),
		directory,
		process.execPath,
		worker,
		() => {},
		async () => "fixture",
	);
	return { directory, manager };
}
async function until(check: () => boolean) {
	const deadline = Date.now() + 15000;
	while (!check()) {
		if (Date.now() > deadline) throw new Error("Stress condition timed out");
		await Bun.sleep(10);
	}
}
function gate() {
	let release!: () => void;
	const promise = new Promise<void>((accept) => {
		release = accept;
	});
	return { promise, release };
}

test("32 simultaneous additions of the same project return one persisted project", async () => {
	const { directory, manager } = await fixture();
	try {
		const projects = await Promise.all(
			Array.from({ length: 32 }, () => manager.addProject(directory)),
		);
		expect(new Set(projects.map((project) => project.id)).size).toBe(1);
		expect(manager.store.state.projects).toHaveLength(1);
		expect(new DesktopStore(manager.store.file).state.projects).toHaveLength(1);
	} finally {
		await manager.close();
	}
}, 30000);

test("archived projects do not hide an active project during concurrent additions", async () => {
	const { directory, manager } = await fixture();
	try {
		const archived = await manager.addProject(directory);
		manager.deleteProject(archived.id);
		const projects = await Promise.all(
			Array.from({ length: 32 }, () => manager.addProject(directory)),
		);
		expect(new Set(projects.map((project) => project.id)).size).toBe(1);
		expect(projects[0].id).not.toBe(archived.id);
		expect(projects[0].archived).toBeUndefined();
		expect(await manager.addProject(directory)).toBe(projects[0]);
		expect(manager.store.state.projects).toHaveLength(2);
	} finally {
		await manager.close();
	}
}, 30000);

test("explicitly named projects sharing folders remain separate", async () => {
	const { directory, manager } = await fixture();
	try {
		const projects = await Promise.all(
			["First workspace", "Second workspace"].map((name) =>
				manager.addProject(directory, name),
			),
		);
		expect(new Set(projects.map((project) => project.id)).size).toBe(2);
		expect(projects.map((project) => project.name)).toEqual([
			"First workspace",
			"Second workspace",
		]);
		expect(manager.store.state.projects).toHaveLength(2);
	} finally {
		await manager.close();
	}
}, 30000);

test("a prepared worktree releases its source folder for a waiting chat", async () => {
	const { directory, manager } = await fixture();
	try {
		const source = join(directory, "source");
		await mkdir(source);
		await git(source, ["init", "-b", "main"]);
		await git(source, [
			"-c",
			"user.name=Fixture",
			"-c",
			"user.email=fixture@example.invalid",
			"commit",
			"--allow-empty",
			"-m",
			"fixture",
		]);
		const project = await manager.addProject(source);
		const isolated = manager.createTask(project.id, true);
		const ordinary = manager.createTask(project.id, false);
		manager.send(isolated.id, "hold the worktree");
		manager.send(ordinary.id, "use the source folder");
		expect(ordinary.status).toBe("queued");
		await until(() => !!manager.running.get(isolated.id)?.ready);
		expect(isolated.cwd).not.toBe(source);
		expect(ordinary.status).not.toBe("queued");
		await until(() => !!manager.running.get(ordinary.id)?.ready);
		expect(ordinary.cwd).toBe(source);
		expect(isolated.status).toBe("running");
	} finally {
		await manager.close();
	}
}, 30000);

test("overlapping stops keep the task leased until command cleanup finishes", async () => {
	const { directory, manager } = await fixture();
	const cleanup = gate();
	const originalStopTask = manager.commands.stopTask.bind(manager.commands);
	let cleanups = 0;
	manager.commands.stopTask = async () => {
		cleanups++;
		await cleanup.promise;
	};
	try {
		const project = await manager.addProject(directory);
		const task = manager.createTask(project.id, false);
		const sibling = manager.createTask(project.id, false);
		manager.send(task.id, "initial");
		await until(() => !!manager.running.get(task.id)?.ready);
		manager.send(sibling.id, "wait for the folder lease");
		const stops = Array.from({ length: 20 }, () => manager.cancel(task.id));
		// The agent may exit before a slower background process has been reaped.
		const child = manager.running.get(task.id)?.child;
		if (!child) throw new Error("Expected a running fixture worker");
		child.stdin.write('{"type":"cancel"}\n');
		await until(
			() =>
				manager.running.get(task.id)?.child?.exitCode === 0 ||
				!manager.running.has(task.id),
		);
		await Bun.sleep(30);
		expect(() =>
			manager.send(task.id, "must not start during cleanup"),
		).toThrow();
		expect(manager.running.has(task.id)).toBe(true);
		expect(sibling.status).toBe("queued");
		expect(cleanups).toBe(1);
		cleanup.release();
		await Promise.all(stops);
		expect(task.status).toBe("cancelled");
		await until(() => !!manager.running.get(sibling.id)?.ready);
		await manager.cancel(sibling.id);
		expect(manager.running.size).toBe(0);
		manager.send(task.id, "explicit continuation");
		await until(() => !!manager.running.get(task.id)?.ready);
		expect(task.status).toBe("running");
	} finally {
		cleanup.release();
		manager.commands.stopTask = originalStopTask;
		await manager.close();
	}
}, 30000);
