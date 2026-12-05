import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { MemoryStore, memoryBudgetTokens } from "@plinycode/core/memory";
import { type AgentMessage, CHARS_PER_TOKEN } from "@plinycode/shared";
import { git } from "../src/git";
import { readDesktopMemorySnapshot } from "../src/memory-snapshot";
import { prepareDesktopMemory, withRelevantMemory } from "../src/worker-memory";

test("workers reuse their chat's two memory tiers and apply the active repository, budget and switch", async () => {
	const scratch = resolve(import.meta.dir, "../../../ai_output");
	await mkdir(scratch, { recursive: true });
	const directory = await mkdtemp(join(scratch, "desktop-worker-memory-"));
	const root = join(directory, "shared");
	const cwd = join(directory, "first");
	const other = join(directory, "second");
	for (const [folder, origin] of [
		[cwd, "team-a/first"],
		[other, "team-b/second"],
	]) {
		await mkdir(folder);
		await git(folder, ["init", "--quiet"]);
		await git(folder, [
			"remote",
			"add",
			"origin",
			`https://example.test/${origin}.git`,
		]);
	}
	const location = await new MemoryStore({ rootDir: root }).locate(cwd);
	for (const dir of [location.repoDir, location.groupDir!, location.userDir])
		await mkdir(dir, { recursive: true });
	await writeFile(
		location.repoFile,
		"## Important\n- Build the primary repository in Release.\n\n## Notes\n- Rotate the ORBIT fixture.\n",
	);
	await writeFile(
		location.groupFile!,
		"## Important\n- Keep team A tickets in the changelog.\n",
	);
	await writeFile(
		location.userFile,
		"## Notes\n- Prefer concise output. <!-- type:preference -->\n",
	);

	const run = {
		root,
		cwd,
		directory,
		sessionId: "chat",
		query: "ORBIT fixtures",
		contextWindow: 32_000,
	};
	const memory = await prepareDesktopMemory(run);
	expect(memory?.text).toContain("Build the primary");
	expect(memory?.text).toContain("team A tickets");
	expect(memory?.text).toContain("Prefer concise output");
	expect(memory?.text).not.toContain("ORBIT");
	expect(memory?.text).not.toContain("save_memory");
	expect(memory?.relevant).toContain("[repo] Rotate the ORBIT");
	expect(
		await readDesktopMemorySnapshot(directory, run.sessionId, root, cwd),
	).toEqual(memory);
	expect(
		await readDesktopMemorySnapshot(directory, run.sessionId, root, other),
	).toBeUndefined();
	await writeFile(join(directory, "memory", "damaged.json"), "{");
	expect(
		await readDesktopMemorySnapshot(directory, "damaged", root, cwd),
	).toBeUndefined();
	await writeFile(
		location.userFile,
		"## Important\n- Prefer detailed output.\n",
	);
	expect(
		await prepareDesktopMemory({ ...run, query: "a different turn" }),
	).toEqual(memory);
	expect(
		await prepareDesktopMemory({ ...run, enabled: false }),
	).toBeUndefined();
	expect(
		await prepareDesktopMemory({ ...run, root: undefined }),
	).toBeUndefined();

	const second = await prepareDesktopMemory({
		...run,
		cwd: other,
		sessionId: "other-chat",
	});
	expect(second?.text).toContain("Prefer detailed output");
	expect(second?.text).not.toContain("primary repository");
	expect(second?.text).not.toContain("team A tickets");
	expect(second?.relevant).not.toContain("ORBIT");
	const smallWindow = 1200;
	const limited = await prepareDesktopMemory({
		...run,
		contextWindow: smallWindow,
	});
	expect(limited!.text.length + limited!.relevant.length).toBeLessThanOrEqual(
		memoryBudgetTokens("auto", smallWindow) * CHARS_PER_TOKEN,
	);
});

test("the first real user turn gets one copy of retrieved notes only in the provider request", () => {
	const messages: AgentMessage[] = [
		{
			role: "user",
			id: "notice",
			createdAt: 0,
			content: [{ type: "text", text: "Recovery notice" }],
			metadata: { kind: "recovery_notice" },
		},
		{
			role: "user",
			id: "first",
			createdAt: 1,
			content: [{ type: "text", text: "Original question" }],
		},
		{
			role: "user",
			id: "followup",
			createdAt: 2,
			content: [{ type: "text", text: "Follow-up question" }],
		},
	];
	const relevant = "<relevant_memories>Retained note</relevant_memories>";
	const projected = withRelevantMemory(messages, relevant)!;
	expect(projected[0]).toBe(messages[0]);
	expect(projected[1].content.at(-1)).toEqual({ type: "text", text: relevant });
	expect(projected[2]).toBe(messages[2]);
	expect(messages[1].content).toHaveLength(1);
	expect(withRelevantMemory(projected, relevant)).toBeUndefined();
});
