import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loadDesktopContext, selectedAgentPrompt } from "../src/loaded-context";
import { TaskManager } from "../src/manager";
import { DesktopStore } from "../src/store";

const scratch = resolve(import.meta.dir, "../../../ai_output");
async function fixture() {
	await mkdir(scratch, { recursive: true });
	const dir = await mkdtemp(join(scratch, "desktop-context-"));
	await mkdir(join(dir, ".github", "agents"), { recursive: true });
	await mkdir(join(dir, ".agents", "skills", "fixture-context"), {
		recursive: true,
	});
	await writeFile(
		join(dir, ".github", "agents", "reviewer.agent.md"),
		"---\nname: fixture-reviewer\ndescription: Review changes\n---\nCUSTOM_ROLE\n",
	);
	await writeFile(
		join(dir, ".github", "agents", "invalid.md"),
		"Missing frontmatter",
	);
	await writeFile(
		join(dir, ".agents", "skills", "fixture-context", "SKILL.md"),
		"---\nname: fixture-context\ndescription: Verify context\n---\nSKILL_BODY\n",
	);
	await writeFile(join(dir, "AGENTS.md"), "ROOT_RULE\n");
	return dir;
}

test("desktop inventory uses engine records and exposes skills to the executor", async () => {
	const dir = await fixture();
	const context = await loadDesktopContext(dir);
	try {
		expect(context.snapshot.agents).toContainEqual(
			expect.objectContaining({ name: "fixture-reviewer", scope: "workspace" }),
		);
		expect(
			context.snapshot.agents.find((entry) => entry.name === "invalid.md")
				?.error,
		).toBeTruthy();
		expect(context.snapshot.skills).toContainEqual(
			expect.objectContaining({ name: "fixture-context", scope: "workspace" }),
		);
		expect(
			context.snapshot.rules.some(
				(rule) => rule.path === join(dir, "AGENTS.md"),
			),
		).toBe(true);
		const execute = context.service.createSkillsExecutor?.();
		if (!execute) throw new Error("Skills executor is missing");
		expect(
			await execute(
				"fixture-context",
				undefined,
				{} as Parameters<typeof execute>[2],
			),
		).toContain("SKILL_BODY");
		const base =
			"You are Cline, an assistant.\n\nTool and permission instructions.";
		expect(selectedAgentPrompt(context, "fixture-reviewer", base)).toBe(
			"CUSTOM_ROLE\n\nTool and permission instructions.",
		);
		expect(selectedAgentPrompt(context, undefined, base)).toBe(base);
		expect(() => selectedAgentPrompt(context, "missing-agent", base)).toThrow(
			"unavailable",
		);
	} finally {
		context.service.stop();
	}
});

test("selection persists, rejects undiscovered agents and guards changes across async discovery", async () => {
	const dir = await fixture();
	const context = await loadDesktopContext(dir);
	context.service.stop();
	const store = new DesktopStore(join(dir, "state.json"));
	const manager = new TaskManager(
		store,
		dir,
		process.execPath,
		"unused",
		() => {},
	);
	const project = await manager.addProject(dir);
	const task = manager.createTask(project.id, false);
	manager.loadContext = async () => context.snapshot;
	await manager.selectAgent(task.id, "fixture-reviewer");
	expect(new DesktopStore(store.file).state.tasks[0].agent).toBe(
		"fixture-reviewer",
	);
	await expect(manager.selectAgent(task.id, "missing-agent")).rejects.toThrow(
		"unavailable",
	);
	manager.loadContext = async () => {
		task.status = "running";
		return context.snapshot;
	};
	await expect(
		manager.selectAgent(task.id, "fixture-reviewer"),
	).rejects.toThrow("Stop this task");
	task.status = "completed";
	let finishScan: (value: typeof context.snapshot) => void = () => {};
	manager.loadContext = () =>
		new Promise((resolve) => {
			finishScan = resolve;
		});
	const selection = manager.selectAgent(task.id, "fixture-reviewer");
	expect(() => manager.send(task.id, "Do not race agent selection")).toThrow(
		"selection to finish",
	);
	finishScan(context.snapshot);
	await selection;
	await manager.selectAgent(task.id);
	expect(task.agent).toBeUndefined();
});

test("saved workspace toggles follow files into a worktree and reach the skills executor", async () => {
	const source = await fixture();
	const worktree = await fixture();
	const store = new DesktopStore(join(source, "state.json"));
	const manager = new TaskManager(
		store,
		source,
		process.execPath,
		"unused",
		() => {},
	);
	const project = await manager.addProject(source);
	const task = manager.createTask(project.id);
	const inventory = await loadDesktopContext(source);
	inventory.service.stop();
	manager.loadContext = async () => inventory.snapshot;
	const skill = inventory.snapshot.skills.find(
		(entry) => entry.name === "fixture-context",
	)!;
	await manager.setContextEnabled(task.id, "skills", false, skill.path);
	await manager.setContextEnabled(task.id, "agents", false);
	await expect(
		manager.setContextEnabled(task.id, "rules", false, skill.path),
	).rejects.toThrow("unavailable");
	const state = new DesktopStore(store.file).state;
	const workspace = Object.values(state.workspaceContexts!)[0];
	const context = await loadDesktopContext(worktree, {
		workspace,
		global: state.globalContext,
	});
	try {
		expect(
			context.snapshot.skills.find((entry) => entry.name === skill.name)
				?.disabled,
		).toBe(true);
		expect(
			context.configs.some((agent) => agent.name === "fixture-reviewer"),
		).toBe(false);
		expect(selectedAgentPrompt(context, "fixture-reviewer", "generic")).toBe(
			"generic",
		);
		const execute = context.service.createSkillsExecutor!();
		expect(
			await execute(skill.name, undefined, {} as Parameters<typeof execute>[2]),
		).toContain("disabled");
	} finally {
		context.service.stop();
	}
});
