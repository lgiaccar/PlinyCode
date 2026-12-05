/** Project lifecycle exercised through an isolated Electron profile. */
import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = resolve(root, "../../ai_output");
await mkdir(scratch, { recursive: true });
const data = await mkdtemp(join(scratch, "desktop-project-management-"));
const folders = [
	join(data, "first"),
	join(data, "second"),
	join(data, "third"),
];
for (const folder of folders) {
	await mkdir(folder);
	await writeFile(join(folder, "keep.txt"), "project file");
}
const env = Object.fromEntries(
	Object.entries(process.env).filter(
		(entry): entry is [string, string] => entry[1] !== undefined,
	),
);
Object.assign(env, {
	PLINY_DESKTOP_DATA: join(data, "state"),
	CLINE_MEMORY_DATA_DIR: join(data, "memory"),
	PLINY_API_KEY: "fixture-project-key",
	GIT_CEILING_DIRECTORIES: data,
});
delete env.ELECTRON_RUN_AS_NODE;
delete env.PLINY_DESKTOP_TEST_PROJECT;
const packaged = process.env.PLINY_DESKTOP_EXECUTABLE;
const launch = () =>
	_electron.launch({
		executablePath: packaged ?? createRequire(import.meta.url)("electron"),
		args: [
			...(packaged ? [] : [root]),
			`--user-data-dir=${join(data, "profile")}`,
		],
		env,
		timeout: 40_000,
	});
let application = await launch();
try {
	let page = await application.firstWindow();
	const snapshot = () =>
		page.evaluate(
			async () => (await window.plinycode.invoke({ type: "snapshot" })).state,
		);
	const choose = (paths: string[]) =>
		application.evaluate(({ dialog }, paths) => {
			dialog.showOpenDialog = async () => ({
				canceled: !paths.length,
				filePaths: paths,
			});
		}, paths);
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("button", { name: "Manage memories" }).click();
	const personalPanel = page.getByRole("dialog", {
		name: "Memory",
		exact: true,
	});
	await personalPanel.getByRole("button", { name: "Add memory" }).click();
	assert.deepEqual(
		await personalPanel.locator("select option").allTextContents(),
		["Personal · all projects"],
	);
	await personalPanel.getByRole("button", { name: "Cancel" }).click();
	await personalPanel.getByRole("button", { name: "Close" }).click();
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("button", { name: /Add project/ }).click();
	assert.equal(
		await page
			.getByRole("button", { name: "Create project", exact: true })
			.isEnabled(),
		false,
	);
	await page
		.getByLabel("Project name", { exact: true })
		.fill("Cancelled workspace");
	await choose([]);
	await page.getByRole("button", { name: "Add folders…" }).click();
	assert.equal((await snapshot()).projects.length, 0);
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	assert.equal((await snapshot()).projects.length, 0);

	await page.getByRole("button", { name: /Add project/ }).click();
	await page.getByLabel("Project name", { exact: true }).fill("My workspace");
	await choose(folders.slice(0, 2));
	await page.getByRole("button", { name: "Add folders…" }).click();
	await page.screenshot({ path: join(data, "new-project.png") });
	await page
		.getByRole("button", { name: "Create project", exact: true })
		.click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	let state = await snapshot();
	const projectId = state.projects[0].id,
		chatId = state.tasks[0].id;
	assert.equal(state.projects[0].name, "My workspace");
	assert.deepEqual(state.projects[0].folders, folders.slice(0, 2));
	const composer = page.getByRole("textbox", { name: "Message PlinyCode" });
	const personal = "I prefer a concise summary after builds.";
	const repoRule = "Use the checked-in assembly configuration.";
	const remember = page.getByRole("dialog", { name: "Remember", exact: true });
	for (const [command, scope] of [
		[`/remember ${personal}`, "user"],
		[`/remember --repo ${repoRule}`, "repo"],
	]) {
		await composer.fill(command);
		await composer.press("Enter");
		await remember.waitFor();
		assert.equal(await remember.getByLabel("Scope").inputValue(), scope);
		await remember.getByRole("button", { name: "Save memory" }).click();
		await remember.waitFor({ state: "hidden" });
		assert.equal(await composer.inputValue(), "");
	}
	assert.equal((await snapshot()).tasks[0].messages.length, 0);
	await page
		.getByRole("textbox", { name: "Message PlinyCode" })
		.fill("Preserve my unsent draft");

	// A fixture token stays with the original repository when the primary root changes.
	await page.evaluate(
		(id) =>
			window.plinycode.invoke({
				type: "savePrRepository",
				id,
				repository: {
					provider: "github",
					apiUrl: "https://api.github.com",
					owner: "fixture",
					repository: "fixture",
					apiVersion: "7.0",
				},
				token: "project-fixture-token",
			}),
		projectId,
	);
	await page.getByTitle("Project settings").click();
	await page
		.getByRole("button", { name: `Remove ${folders[0]}`, exact: true })
		.click();
	await choose([folders[2]]);
	await page.getByRole("button", { name: "Add folders…" }).click();
	await page
		.getByLabel("Project name", { exact: true })
		.fill("Renamed workspace");
	await page.screenshot({ path: join(data, "edit-project.png") });
	await page.getByRole("button", { name: "Save project", exact: true }).click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	state = await snapshot();
	assert.deepEqual(state.projects[0].folders, folders.slice(1));
	assert.deepEqual(state.tasks[0].folders, folders.slice(0, 2));
	assert.equal(state.tasks[0].sourceProject?.path, folders[0]);
	const secretFile = join(data, "state", "mcp-secrets.json");
	const secrets = JSON.parse(await readFile(secretFile, "utf8"));
	assert.equal(secrets[`pr:${projectId}`], undefined);
	assert.ok(secrets[`pr:${state.tasks[0].sourceProject?.id}`]);
	assert.equal(JSON.stringify(state).includes("project-fixture-token"), false);

	await page.getByTitle("New chat in Renamed workspace").click();
	await page.waitForFunction(
		() => document.querySelectorAll(".chat-link").length === 2,
	);
	assert.deepEqual((await snapshot()).tasks[0].folders, folders.slice(1));
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("button", { name: "Manage memories" }).click();
	const memoryPanel = page.getByRole("dialog", { name: "Memory", exact: true });
	await memoryPanel.getByText(personal, { exact: true }).waitFor();
	assert.equal(
		await memoryPanel.getByText(repoRule, { exact: true }).count(),
		0,
	);
	const updated = "I prefer a short build summary.";
	await memoryPanel.getByRole("button", { name: "Edit", exact: true }).click();
	await memoryPanel.getByLabel("Memory text").fill(updated);
	await memoryPanel.getByRole("button", { name: "Save memory" }).click();
	await memoryPanel.getByText(updated, { exact: true }).waitFor();
	await memoryPanel.getByRole("button", { name: "Close", exact: true }).click();
	const enabled = page.getByRole("checkbox", {
		name: "Use memory in Desktop chats",
	});
	const saveDefaults = page.getByRole("button", { name: "Save defaults" });
	await enabled.uncheck();
	await saveDefaults.click();
	await saveDefaults.waitFor({ state: "hidden" });
	await composer.fill("/forget build summary");
	await composer.press("Enter");
	await page.getByRole("alert").filter({ hasText: "Memory is off." }).waitFor();
	assert.equal(await composer.inputValue(), "/forget build summary");
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	assert.equal(await enabled.isChecked(), false);
	await enabled.check();
	await saveDefaults.click();
	await saveDefaults.waitFor({ state: "hidden" });
	await composer.fill("/forget build summary");
	await composer.press("Enter");
	const forget = page.getByRole("dialog", { name: "Forget a memory" });
	await forget.getByRole("button", { name: "Remove…" }).click();
	await forget.getByText(updated, { exact: true }).waitFor();
	await forget.getByRole("button", { name: "Back" }).click();
	await forget.getByText(updated, { exact: true }).waitFor();
	await forget.getByRole("button", { name: "Remove…" }).click();
	await forget.getByRole("button", { name: "Confirm removal" }).click();
	await forget.waitFor({ state: "hidden" });
	assert.equal(await composer.inputValue(), "");
	await composer.fill("/forget build summary");
	await composer.press("Enter");
	await forget.getByText("No matching memories.").waitFor();
	await forget.getByRole("button", { name: "Close", exact: true }).click();
	assert.equal(await composer.inputValue(), "/forget build summary");
	await composer.fill("");
	console.log(
		"PASS: personal and repository memory, Desktop commands, settings edits, and confirmed removal",
	);
	const originalChat = page.locator(".chat-row").nth(1);
	const rename = originalChat.getByRole("button", { name: "Rename chat" });
	await rename.click();
	const renameDialog = page.getByRole("dialog", { name: "Rename chat" });
	const name = renameDialog.getByRole("textbox", { name: "Chat name" });
	assert.equal(await name.inputValue(), "New conversation");
	await name.fill(" ");
	assert.equal(
		await renameDialog.getByRole("button", { name: "Save" }).isEnabled(),
		false,
	);
	await name.press("Escape");
	await renameDialog.waitFor({ state: "hidden" });
	assert.equal(
		(await snapshot()).tasks.find((task) => task.id === chatId)?.title,
		"New conversation",
	);
	await rename.click();
	await name.fill("  Assembly review  ");
	await name.press("Enter");
	await renameDialog.waitFor({ state: "hidden" });
	const renamedChat = page.getByRole("button", {
		name: "Assembly review",
		exact: true,
	});
	await renamedChat.waitFor();
	assert.equal(
		await page.locator(".chat-link.selected").innerText(),
		"New conversation",
	);
	await renamedChat.click();
	await page
		.getByRole("heading", { name: "Assembly review", exact: true })
		.waitFor();
	assert.equal(
		await page.getByRole("textbox", { name: "Message PlinyCode" }).inputValue(),
		"Preserve my unsent draft",
	);

	await page.getByTitle("Project settings").click();
	await page
		.getByRole("button", { name: "Delete project…", exact: true })
		.click();
	assert.equal(
		await page.getByLabel("Also delete saved chats").isChecked(),
		false,
	);
	await page
		.getByRole("button", { name: "Delete project, keep chats", exact: true })
		.click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	assert.equal(await page.locator(".active-projects .project").count(), 0);
	assert.equal(await page.locator(".archived-projects .chat-link").count(), 2);
	await application.close();
	application = await launch();
	page = await application.firstWindow();
	await page
		.locator(".archived-projects")
		.getByRole("button", { name: "Assembly review", exact: true })
		.click();
	assert.equal(
		await page.getByRole("textbox", { name: "Message PlinyCode" }).inputValue(),
		"Preserve my unsent draft",
	);
	state = await snapshot();
	assert.equal(state.projects[0].archived, true);
	assert.equal(
		state.tasks.find((task) => task.id === chatId)?.projectId,
		projectId,
	);
	await page.getByTitle("Project settings").click();
	await page
		.getByRole("button", { name: "Restore project", exact: true })
		.click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	assert.equal(await page.locator(".active-projects .project").count(), 1);

	await page.getByTitle("Project settings").click();
	await page
		.getByRole("button", { name: "Delete project…", exact: true })
		.click();
	await page.getByLabel("Also delete saved chats").check();
	await page
		.getByRole("button", { name: "Delete project and chats", exact: true })
		.click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	state = await snapshot();
	assert.equal(state.projects.length, 0);
	assert.equal(state.tasks.length, 0);
	assert.deepEqual(JSON.parse(await readFile(secretFile, "utf8")), {});
	assert.deepEqual(
		await page.evaluate(
			async () =>
				(await window.plinycode.invoke({ type: "loadDrafts" })).drafts,
		),
		{},
	);
	for (const folder of folders)
		assert.equal(
			await readFile(join(folder, "keep.txt"), "utf8"),
			"project file",
		);
	await assert.rejects(stat(join(data, "state", "tasks", chatId)));
	await application.close();
	application = await launch();
	page = await application.firstWindow();
	await page.getByRole("button", { name: /Add project/ }).waitFor();
	assert.equal((await snapshot()).tasks.length, 0);
	assert.equal((await snapshot()).projects.length, 0);
	console.log(`Project lifecycle screenshots: ${data}`);
	console.log(
		"PASS: named multi-folder creation, cancellation, primary removal, old chat roots, archive/restore, persisted drafts and opt-in deletion",
	);
} finally {
	await application.close();
}
