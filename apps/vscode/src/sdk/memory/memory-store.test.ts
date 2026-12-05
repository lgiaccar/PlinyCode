import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import * as path from "node:path"
import {
	ConversationMemorySnapshots,
	createSaveMemoryTool,
	MemoryStore,
	parseSaveMemoryInput,
	repoKeyFromIdentity,
	selectMemories,
	topicFileName,
	withFileLock,
} from "@plinycode/core/memory"
import { CHARS_PER_TOKEN } from "@plinycode/shared"
import type { GitRunner } from "@plinycode/shared/node"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const REMOTE: GitRunner = async (args) =>
	args.join(" ") === "remote get-url origin"
		? { stdout: "git@github.com:org/repo.git\n", exitCode: 0 }
		: { stdout: "", exitCode: 128 }

let root: string

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(tmpdir(), "plinycode-memory-"))
})

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true })
})

describe("MemoryStore", () => {
	it("keeps repository memory under the repo key and personal memory apart", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const repo = await store.save("/work/a", { scope: "repo", text: "Use bun", importance: "normal" })
		const user = await store.save("/work/a", { scope: "user", text: "Always answer briefly", importance: "high" })

		expect(path.dirname(repo.file)).toMatch(/repos[\\/]org-repo-[0-9a-f]{8}$/)
		expect(user.file).toBe(path.join(root, "user", "MEMORY.md"))
		expect(await fs.readFile(repo.file, "utf8")).toContain("- Use bun")
		expect(await fs.readFile(user.file, "utf8")).toContain("## Important\n\n- Always answer briefly")
		const note = JSON.parse(await fs.readFile(path.join(path.dirname(repo.file), "repo.json"), "utf8"))
		expect(note).toEqual({ identity: "github.com/org/repo", kind: "remote" })
	})

	it("manages only personal entries when no project is selected", async () => {
		let gitCalls = 0
		const personal = new MemoryStore({
			rootDir: root,
			runGit: async (...args) => {
				gitCalls++
				return REMOTE(...args)
			},
		})
		const project = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const text = "Always show pull request titles in full"
		const repo = await project.save("/project", { text, scope: "repo", importance: "normal" })
		const before = await fs.readFile(repo.file, "utf8")
		const [repoEntry] = await project.entries("/project")
		expect(await personal.entries()).toEqual([])
		await personal.save(undefined, { text, scope: "user", importance: "normal" })
		const [userEntry] = await personal.entries()
		expect(userEntry).toMatchObject({ scope: "user", text })
		await personal.edit(undefined, userEntry.id, { pinned: true }, text)
		expect(await personal.entries()).toEqual([{ ...userEntry, pinned: true }])
		await expect(personal.edit(undefined, repoEntry.id, { pinned: true })).rejects.toThrow()
		await expect(personal.save(undefined, { text, scope: "group", importance: "normal" })).rejects.toThrow()
		await expect(personal.remove(undefined, "repo", { texts: [text], topicFiles: [] })).rejects.toThrow()
		expect(await personal.remove(undefined, "user", { texts: [text], topicFiles: [], exactText: text })).toBe(1)
		expect(await personal.entries()).toEqual([])
		expect(await fs.readFile(repo.file, "utf8")).toBe(before)
		expect(await fs.readdir(path.join(root, "repos"))).toEqual([path.basename(path.dirname(repo.file))])
		expect(gitCalls).toBe(0)
	})

	it("opens a legacy origin key and writes credential-free repository metadata", async () => {
		const remote = "https://alice:fixture-password@example.org/team/repo.git?token=fixture-query#fixture-fragment"
		const legacyIdentity = "example.org/team/repo.git?token=fixture-query#fixture-fragment"
		const legacyKey = repoKeyFromIdentity(legacyIdentity)
		const legacyDir = path.join(root, "repos", legacyKey)
		await fs.mkdir(legacyDir, { recursive: true })
		await fs.writeFile(path.join(legacyDir, "MEMORY.md"), "## Notes\n\n- A convention saved by the previous host\n")
		await fs.writeFile(path.join(legacyDir, "repo.json"), JSON.stringify({ identity: legacyIdentity, remote, group: false }))
		const store = new MemoryStore({ rootDir: root, runGit: async () => ({ stdout: remote, exitCode: 0 }) })
		expect((await store.read("/project")).repoText).toContain("A convention saved by the previous host")
		const result = await store.save("/project", { text: "Always review the manifest", scope: "repo", importance: "normal" })
		expect(path.dirname(result.file)).toBe(legacyDir)
		expect(await fs.readdir(path.join(root, "repos"))).toEqual([legacyKey])
		expect(JSON.parse(await fs.readFile(path.join(legacyDir, "repo.json"), "utf8"))).toEqual({
			identity: "example.org/team/repo",
			kind: "remote",
			group: false,
		})
	})

	it("serializes concurrent saves to one file", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		await Promise.all(
			Array.from({ length: 10 }, (_, index) =>
				store.save("/work/a", { scope: "repo", text: `fact ${index}`, importance: "normal" }),
			),
		)
		const content = await store.read("/work/a")
		for (let index = 0; index < 10; index++) {
			expect(content.repoText).toMatch(new RegExp(`^- fact ${index} <!-- added:\\d{4}-\\d{2}-\\d{2} -->$`, "m"))
		}
	})

	it("does not lose an entry when two windows save to one file at once", async () => {
		// Two stores stand for two VS Code windows: separate queues, one file.
		const first = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const second = new MemoryStore({ rootDir: root, runGit: REMOTE })
		await Promise.all(
			Array.from({ length: 8 }, (_, index) =>
				(index % 2 === 0 ? first : second).save("/work/a", {
					scope: "repo",
					text: `window fact ${index}`,
					importance: "normal",
				}),
			),
		)
		const content = await first.read("/work/a")
		for (let index = 0; index < 8; index++) {
			expect(content.repoText).toMatch(new RegExp(`^- window fact ${index} <!--`, "m"))
		}
		const files = await fs.readdir(path.dirname(content.location.repoFile))
		expect(files.some((name) => name.endsWith(".lock"))).toBe(false)
	})

	it("keeps concurrent writers serialized when recovering a lock left by a window that died", async () => {
		const file = path.join(root, "stale", "MEMORY.md")
		await fs.mkdir(path.dirname(file), { recursive: true })
		await fs.writeFile(`${file}.lock`, "")
		const old = new Date(Date.now() - 60_000)
		await fs.utimes(`${file}.lock`, old, old)
		let total = 0
		await Promise.all(
			Array.from({ length: 4 }, () =>
				withFileLock(file, async () => {
					const previous = total
					await new Promise((resolve) => setTimeout(resolve, 10))
					total = previous + 1
				}),
			),
		)
		expect(total).toBe(4)
		expect(await fs.readdir(path.dirname(file))).toEqual([])
	})

	it("rejects a contending write while an old lock still has a live owner", async () => {
		const file = path.join(root, "MEMORY.md")
		await fs.writeFile(file, "original")
		const lock = `${file}.lock`
		await fs.writeFile(lock, String(process.pid))
		const old = new Date(Date.now() - 60_000)
		await fs.utimes(lock, old, old)
		await expect(withFileLock(file, () => fs.writeFile(file, "overwritten"))).rejects.toThrow(/updating memory/)
		expect(await fs.readFile(file, "utf8")).toBe("original")
		expect(await fs.readFile(lock, "utf8")).toBe(String(process.pid))
	})

	it("writes details to a topic file and lists it", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const result = await store.save("/work/a", {
			scope: "repo",
			text: "The release has three steps",
			importance: "normal",
			topic: "Release steps",
			details: "1. tick\n2. build\n3. publish",
		})
		expect(result.topicFile).toBeDefined()
		expect(await fs.readFile(result.topicFile ?? "", "utf8")).toBe("# Release steps\n\n1. tick\n2. build\n3. publish\n")
		const content = await store.read("/work/a")
		expect(content.repoText).toContain("(details: release-steps.md)")
		expect(content.repoTopics).toEqual([{ path: result.topicFile, summary: "Release steps" }])
	})

	it("reports a duplicate without writing it twice", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		await store.save("/work/a", { scope: "repo", text: "Use bun", importance: "normal" })
		const again = await store.save("/work/a", { scope: "repo", text: "use bun", importance: "high" })
		expect(again.inserted).toBe(false)
	})

	it("refuses a change log unless the user asked for that wording", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const refused = await store.save("/work/a", {
			scope: "repo",
			text: "Fixed the sync bug: now flushes the buffer",
			importance: "high",
		})
		expect(refused).toMatchObject({ inserted: false, rejected: "change-log" })
		expect((await store.read("/work/a")).repoText).toBe("")
		const forced = await store.save("/work/a", {
			scope: "repo",
			text: "Fixed the sync bug: now flushes the buffer",
			importance: "normal",
			force: true,
		})
		expect(forced.inserted).toBe(true)
	})

	it("keeps Important for rules and gotchas, and for at most 15 entries", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const statement = await store.save("/work/a", {
			scope: "repo",
			text: "The benchmark pipeline aggregates results into a markdown artifact",
			importance: "high",
		})
		expect(statement).toMatchObject({ inserted: true, importance: "normal", demoted: "not-a-rule" })
		for (let index = 0; index < 15; index++) {
			const rule = await store.save("/work/a", {
				scope: "repo",
				text: `Never touch file number ${index}`,
				importance: "high",
			})
			expect(rule.importance).toBe("high")
		}
		const full = await store.save("/work/a", { scope: "repo", text: "Always run the linter first", importance: "high" })
		expect(full).toMatchObject({ inserted: true, importance: "normal", demoted: "important-full" })
		const text = (await store.read("/work/a")).repoText
		expect(text.indexOf("## Notes")).toBeLessThan(text.indexOf("- Always run the linter first"))
		expect(text.indexOf("## Notes")).toBeLessThan(text.indexOf("- The benchmark pipeline"))
	})

	it("stops a conversation after 8 memories, except for the user's own", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		for (let index = 0; index < 8; index++) {
			const result = await store.save("/work/a", {
				scope: "repo",
				text: `Use setting number ${index}`,
				importance: "normal",
				conversationId: "conv",
			})
			expect(result.inserted).toBe(true)
		}
		const capped = await store.save("/work/a", {
			scope: "repo",
			text: "Use setting number nine",
			importance: "normal",
			conversationId: "conv",
		})
		expect(capped).toMatchObject({ inserted: false, rejected: "conversation-cap" })
		const other = await store.save("/work/a", {
			scope: "repo",
			text: "Use setting number ten",
			importance: "normal",
			conversationId: "other",
		})
		expect(other.inserted).toBe(true)
		const forced = await store.save("/work/a", {
			scope: "repo",
			text: "Use setting number eleven",
			importance: "normal",
			conversationId: "conv",
			force: true,
		})
		expect(forced.inserted).toBe(true)
	})

	it("offers change logs and duplicates for cleanup, in any section", async () => {
		const now = new Date(2026, 9, 20)
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE, now: () => now })
		const location = await store.locate("/work/a")
		await fs.mkdir(location.repoDir, { recursive: true })
		await fs.writeFile(
			location.repoFile,
			[
				"# M",
				"",
				"## Important",
				"",
				"- Fixed LineFilterBuf::sync() bug: now flushes the buffer <!-- added:2026-10-19 -->",
				"- Always use py.exe when python is not on PATH <!-- added:2026-10-19 -->",
				"",
				"## Notes",
				"",
				"- Release workflow: build with make.bat release cli, then run package_cli.ps1 <!-- added:2026-10-19 -->",
				"- Release workflow: build with make.bat release cli, then run package_cli.ps1 -OutDir <path> -PackageVersion <ver> <!-- added:2026-10-19 -->",
				"- Stale note <!-- added:2026-01-02 -->",
				"",
			].join("\n"),
		)
		expect(await store.pruneCandidates("/work/a")).toEqual([
			{ scope: "repo", text: "Fixed LineFilterBuf::sync() bug: now flushes the buffer", reason: "change-log" },
			{
				scope: "repo",
				text: "Release workflow: build with make.bat release cli, then run package_cli.ps1",
				reason: "duplicate",
			},
			{ scope: "repo", text: "Stale note" },
		])
		// Kept by the user: not offered again for 90 days.
		await store.touch("/work/a", ["Fixed LineFilterBuf::sync() bug: now flushes the buffer"])
		expect((await store.pruneCandidates("/work/a")).map((candidate) => candidate.reason)).toEqual(["duplicate", undefined])
	})

	it("creates an empty memory file from the template", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const file = await store.ensureFile("/work/a", "repo")
		expect(await fs.readFile(file, "utf8")).toBe("# Repository memory: github.com/org/repo\n\n## Important\n\n## Notes\n")
	})

	it("dates entries and bumps a near duplicate's date instead of adding a line", async () => {
		let now = new Date(2026, 9, 1)
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE, now: () => now })
		const first = await store.save("/work/a", {
			scope: "repo",
			text: "Always run bun install with --frozen-lockfile",
			importance: "normal",
		})
		expect(await fs.readFile(first.file, "utf8")).toContain(
			"- Always run bun install with --frozen-lockfile <!-- added:2026-10-01 -->",
		)

		now = new Date(2026, 9, 17)
		const again = await store.save("/work/a", {
			scope: "repo",
			text: "always run `bun install --frozen-lockfile`.",
			importance: "normal",
		})
		expect(again.inserted).toBe(false)
		expect(again.duplicateOf).toBe("Always run bun install with --frozen-lockfile")
		const text = await fs.readFile(first.file, "utf8")
		expect(text).toContain("- Always run bun install with --frozen-lockfile <!-- added:2026-10-01 used:2026-10-17 -->")
		expect(text.match(/frozen-lockfile/g)).toHaveLength(1)
	})

	it("offers stale notes and orphaned topic files for pruning, and removes only what was approved", async () => {
		const now = new Date(2026, 9, 17)
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE, now: () => now })
		const location = await store.locate("/work/a")
		await fs.mkdir(location.repoDir, { recursive: true })
		await fs.writeFile(
			location.repoFile,
			[
				"# Repository memory",
				"",
				"## Important",
				"",
				"- Old but important <!-- added:2025-01-01 -->",
				"",
				"## Notes",
				"",
				"- Fresh note <!-- added:2026-10-01 -->",
				"- Stale note (details: stale-topic.md) <!-- added:2026-01-02 -->",
				"- Pinned stale note <!-- added:2026-01-01 pinned -->",
				"- Undated hand-written note",
				"",
			].join("\n"),
		)
		const old = new Date(2026, 0, 1)
		for (const name of ["stale-topic.md", "orphan.md"]) {
			await fs.writeFile(path.join(location.repoDir, name), `# ${name}\n\ndetail\n`)
			await fs.utimes(path.join(location.repoDir, name), old, old)
		}
		await fs.writeFile(path.join(location.repoDir, "recent-orphan.md"), "# recent\n")

		const candidates = await store.pruneCandidates("/work/a")
		expect(candidates).toEqual([
			{ scope: "repo", text: "Stale note (details: stale-topic.md)" },
			{ scope: "repo", text: "Topic file orphan.md (orphan.md): no entry points to it", topicFile: "orphan.md" },
		])

		const removed = await store.remove("/work/a", "repo", {
			texts: [candidates[0].text],
			topicFiles: ["orphan.md", "../MEMORY.md"],
		})
		expect(removed).toBe(2)
		const text = await fs.readFile(location.repoFile, "utf8")
		expect(text).not.toContain("Stale note (details")
		expect(text).toContain("- Pinned stale note <!-- added:2026-01-01 pinned -->")
		expect(text).toContain("- Undated hand-written note")
		const files = await fs.readdir(location.repoDir)
		// The topic file went with its entry; the hand-made recent one stays.
		expect(files).not.toContain("stale-topic.md")
		expect(files).not.toContain("orphan.md")
		expect(files).toContain("recent-orphan.md")
	})

	it("keeps a declined prune item out of proposals by marking it as used", async () => {
		const now = new Date(2026, 9, 17)
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE, now: () => now })
		const location = await store.locate("/work/a")
		await fs.mkdir(location.repoDir, { recursive: true })
		await fs.writeFile(location.repoFile, "# M\n\n## Notes\n\n- Stale note <!-- added:2026-01-02 -->\n")
		expect(await store.pruneCandidates("/work/a")).toHaveLength(1)
		expect(await store.touch("/work/a", ["Stale note"])).toBe(1)
		expect(await fs.readFile(location.repoFile, "utf8")).toContain("- Stale note <!-- added:2026-01-02 used:2026-10-17 -->")
		expect(await store.pruneCandidates("/work/a")).toEqual([])
	})
})

describe("topicFileName", () => {
	it("makes a safe file name and refuses MEMORY", () => {
		expect(topicFileName("Build quirks!")).toBe("build-quirks.md")
		expect(topicFileName("../../etc/passwd")).toBe("etc-passwd.md")
		expect(topicFileName("memory.md")).toBeUndefined()
	})
})

describe("Memory selection", () => {
	it("bounds user memory and keeps whole entries in prefix fallback", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		for (let index = 0; index < 40; index++) {
			await store.save("/work/a", { scope: "user", text: `personal preference number ${index}`, importance: "normal" })
			await store.save("/work/a", { scope: "repo", text: `repository fact number ${index}`, importance: "normal" })
		}
		const selection = selectMemories(await store.read("/work/a"), 800, "unmatched-query")
		expect(selection.summary.chars).toBeLessThanOrEqual(800 * CHARS_PER_TOKEN)
		expect(selection.cut.length).toBeGreaterThan(0)
		expect(selection.relevant).toContain("repository fact number 39")
		expect(selection.relevant).not.toContain("repository fact number 0\n")
		expect(selection.relevant).not.toContain("<!--")
		const personal = selection.loaded
			.filter((item) => item.entry.scope === "user")
			.reduce((sum, item) => sum + item.entry.text.length, 0)
		expect(personal).toBeLessThanOrEqual(1000 * CHARS_PER_TOKEN * 0.25)
	})
	it("loads no text at zero and explains saving when memory is empty", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		expect(selectMemories(await store.read("/work/a"), 0).text).toBe("")
		const empty = selectMemories(await store.read("/work/a"), 4000)
		expect(empty.text).toContain("save_memory")
		expect(empty.summary.entries).toBe(0)
	})
})

describe("ConversationMemorySnapshots", () => {
	it("reads the files once per conversation, so a save mid-conversation does not change its prompt", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		await store.save("/work/a", { scope: "repo", text: "Always use the first workflow", importance: "high" })
		const snapshots = new ConversationMemorySnapshots({ getMaxTokens: () => 4000, read: (cwd) => store.read(cwd) })

		const started = await snapshots.prepare(undefined, "/work/a")
		started.bindToSession("conv-1")
		await store.save("/work/a", { scope: "repo", text: "Never invoke the second workflow", importance: "high" })

		const rebuilt = await snapshots.prepare("conv-1", "/work/a")
		expect(rebuilt.section).toBe(started.section)
		expect(rebuilt.section).not.toContain("second workflow")

		const next = await snapshots.prepare(undefined, "/work/a")
		expect(next.section).toContain("second workflow")
	})

	it("shows nothing while the budget is 0", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const snapshots = new ConversationMemorySnapshots({ getMaxTokens: () => 0, read: (cwd) => store.read(cwd) })
		expect((await snapshots.prepare(undefined, "/work/a")).section).toBeUndefined()
	})
})

describe("save_memory", () => {
	it("accepts what models send", () => {
		expect(parseSaveMemoryInput({ memory: "x", scope: "global", important: true })).toEqual({
			scope: "user",
			text: "x",
			importance: "high",
			topic: undefined,
			details: undefined,
		})
		expect(parseSaveMemoryInput({ text: "y", importance: "low" }).importance).toBe("normal")
		expect(() => parseSaveMemoryInput({})).toThrow(/Nothing to save/)
	})

	it("saves and says where", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const tool = createSaveMemoryTool({ store, getCwd: () => "/work/a", getMaxTokens: () => 4000 })
		const context = { agentId: "a", iteration: 1 }
		expect(await tool.execute({ text: "Use bun", importance: "high" }, context)).toMatch(
			/^Saved to .*at the top of Important\. It is available to later conversations through/,
		)
		expect(await tool.execute({ text: "Prefer vitest" }, context)).toMatch(
			/at the top of Notes\. It is available to later conversations through/,
		)
		expect(await tool.execute({ text: "Use bun" }, context)).toMatch(/already in .* as "Use bun"; no line was added/)
		expect(await tool.execute({ text: "prefer Vitest!" }, context)).toMatch(/marked as used today/)
	})

	it("explains a refused change log, a demotion and the conversation cap", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		const tool = createSaveMemoryTool({ store, getCwd: () => "/work/a" })
		const context = { agentId: "a", iteration: 1, sessionId: "conv" }
		expect(await tool.execute({ text: "Added a helper to skip validation", importance: "high" }, context)).toMatch(
			/^Not saved: this reads as a change log .* force: true\.$/,
		)
		expect(await tool.execute({ text: "Added a helper to skip validation", force: true }, context)).toMatch(/^Saved to/)
		expect(await tool.execute({ text: "The pipeline aggregates results", importance: "high" }, context)).toMatch(
			/at the top of Notes\. It asked for Important, but Important is for rules and gotchas/,
		)
		for (let index = 0; index < 7; index++) {
			expect(await tool.execute({ text: `Use setting number ${index}` }, context)).toMatch(/^Saved to/)
		}
		expect(await tool.execute({ text: "Use setting number nine" }, context)).toMatch(
			/^Not saved: this conversation already saved 8 memories/,
		)
		expect(parseSaveMemoryInput({ text: "x", force: "true" }).force).toBe(true)
		expect(parseSaveMemoryInput({ text: "x" }).force).toBeUndefined()
	})

	it("says when the saved entry falls outside the memory budget", async () => {
		const store = new MemoryStore({ rootDir: root, runGit: REMOTE })
		// Fill Important past a tiny budget; the new note under Notes cannot be shown.
		for (let index = 0; index < 14; index++) {
			await store.save("/work/a", {
				scope: "repo",
				text: `Never forget important rule number ${index}`,
				importance: "high",
			})
		}
		const tool = createSaveMemoryTool({ store, getCwd: () => "/work/a", getMaxTokens: () => 60 })
		const context = { agentId: "a", iteration: 1 }
		expect(await tool.execute({ text: "A note nobody will see" }, context)).toMatch(
			/at the top of Notes\. It is outside the memory budget/,
		)
		// Without the budget the tool cannot tell and does not claim either way.
		const blind = createSaveMemoryTool({ store, getCwd: () => "/work/a" })
		expect(await blind.execute({ text: "Another note" }, context)).toMatch(/It is available to later conversations/)
	})
})
