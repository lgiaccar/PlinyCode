/** Large saved histories and IPC bursts in a real isolated Electron instance. */
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import type { State } from "../src/contracts.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = resolve(root, "../../ai_output");
await mkdir(scratch, { recursive: true });
const data = await mkdtemp(join(scratch, "desktop-history-stress-"));
const projectPath = join(data, "project");
const addedPath = join(data, "added-project");
const statePath = join(data, "state");
await Promise.all(
	[projectPath, addedPath, statePath].map((path) => mkdir(path)),
);
const projectId = randomUUID();
const permissions = {
	read: true,
	edit: false,
	commands: false,
	web: false,
	mcp: false,
	subagents: false,
};
const state: State = {
	version: 1,
	settings: {
		model: "pliny/auto-free",
		permissions,
		autoCheckUpdates: false,
		alwaysHideThinking: false,
		notifyTasks: true,
		memoryEnabled: true,
		subagents: { maxConcurrent: 3, maxDepth: 1 },
	},
	projects: [
		{
			id: projectId,
			name: "History stress",
			path: projectPath,
			folders: [projectPath],
			git: false,
			base: "",
			target: "",
			remote: "origin",
			worktreeSource: "local",
		},
	],
	tasks: Array.from({ length: 80 }, (_, index) => ({
		id: randomUUID(),
		projectId,
		title: `History ${index}`,
		model: "pliny/auto-free",
		permissions,
		status: "running",
		worktree: false,
		createdAt: index,
		updatedAt: index,
		messages: Array.from({ length: 120 }, (_, message) => ({
			id: randomUUID(),
			role: message % 2 ? "assistant" : "user",
			at: message,
			text:
				index === 0 && message === 0
					? "İstanbul 🌍 [Done.]"
					: `Chat ${index}, message ${message}. Unicode 🌍.\n\n${"Saved conversation text. ".repeat(8)}`,
		})),
	})),
};
await writeFile(join(statePath, "state.json"), JSON.stringify(state));
const env: Record<string, string> = {
	...Object.fromEntries(
		Object.entries(process.env).filter(
			(entry): entry is [string, string] => entry[1] !== undefined,
		),
	),
	PLINY_DESKTOP_DATA: statePath,
	CLINE_MEMORY_DATA_DIR: join(data, "memory"),
	PLINY_DESKTOP_TEST_PROJECT: addedPath,
	PLINY_API_KEY: "history-stress-fixture",
	GIT_CEILING_DIRECTORIES: data,
};
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
	_electron.launch({
		executablePath: createRequire(import.meta.url)("electron"),
		args: [root, `--user-data-dir=${join(data, "profile")}`],
		env,
		timeout: 60000,
	});
const started = performance.now();
let application = await launch();
try {
	let page = await application.firstWindow();
	page.setDefaultTimeout(30000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.waitForFunction(
		() => document.querySelectorAll(".chat-link").length === 80,
	);
	const snapshot = await page.evaluate(() =>
		window.plinycode.invoke({ type: "snapshot" }),
	);
	assert.ok(
		snapshot.state.tasks.every((task) => task.status === "interrupted"),
	);
	assert.equal(
		snapshot.state.tasks.reduce(
			(count, task) => count + task.messages.length,
			0,
		),
		9600,
	);
	const loaded = performance.now();
	await page.getByRole("button", { name: "History 0", exact: true }).click();
	await page.keyboard.press("Control+f");
	await page.getByRole("searchbox", { name: "Find in chat" }).fill("[done.]");
	await page
		.locator(".find-bar output")
		.getByText("1 of 1", { exact: true })
		.waitFor();
	await page.keyboard.press("Escape");
	for (let index = 0; index < 20; index++) {
		await page.locator(".chat-link").nth(index).click();
		await page.waitForFunction(
			() => document.querySelectorAll(".message").length === 120,
		);
		const composer = page.getByRole("textbox", { name: "Message PlinyCode" });
		await composer.fill(`Draft ${index} survives stress`);
	}
	const switched = performance.now();
	await page.evaluate(async () => {
		await Promise.all(
			Array.from({ length: 16 }, () =>
				window.plinycode.invoke({ type: "addProject" }),
			),
		);
	});
	const afterBurst = await page.evaluate(() =>
		window.plinycode.invoke({ type: "snapshot" }),
	);
	assert.equal(
		afterBurst.state.projects.length,
		2,
		"Concurrent IPC requests must not duplicate projects",
	);
	assert.equal(
		afterBurst.state.tasks.filter((task) => task.projectId === projectId)
			.length,
		80,
	);
	assert.equal(errors.length, 0, errors.join("\n"));
	await page.screenshot({ path: join(data, "history-stress.png") });
	await application.close();
	application = await launch();
	page = await application.firstWindow();
	page.setDefaultTimeout(30000);
	page.on("pageerror", (error) => errors.push(error.message));
	await page.getByRole("button", { name: "History 0", exact: true }).click();
	await page.waitForFunction(
		() =>
			(
				document.querySelector(
					'textarea[aria-label="Message PlinyCode"]',
				) as HTMLTextAreaElement
			)?.value === "Draft 0 survives stress",
	);
	await page.getByRole("button", { name: "History 19", exact: true }).click();
	await page.waitForFunction(
		() =>
			(
				document.querySelector(
					'textarea[aria-label="Message PlinyCode"]',
				) as HTMLTextAreaElement
			)?.value === "Draft 19 survives stress",
	);
	assert.equal(errors.length, 0, errors.join("\n"));
	console.log(
		`PASS: 80 chats / 9600 messages recovered without replay; 20 chat/draft switches; 16 concurrent project requests; restart preserved drafts. Load ${Math.round(loaded - started)} ms, switches ${Math.round(switched - loaded)} ms.`,
	);
} finally {
	await application.close();
}
