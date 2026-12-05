import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import type { CoreSessionConfig } from "@plinycode/core"
import { expect, it, vi } from "vitest"
import { createMemoryServices } from "./index"
import { installMemory } from "./install-memory"

const run = promisify(execFile)
const desktopFixture = fileURLToPath(new URL("../../../../desktop/tests/fixtures/cross-app-memory.ts", import.meta.url))
const scratch = fileURLToPath(new URL("../../../../../ai_output/", import.meta.url))

it("shares personal memory in both directions and keeps repository rules in their originating repository", async () => {
	await mkdir(scratch, { recursive: true })
	const directory = await mkdtemp(join(scratch, "cross-app-memory-"))
	try {
		vi.stubEnv("CLINE_MEMORY_DATA_DIR", join(directory, "memory"))
		const [alpha, beta] = await Promise.all(
			["alpha", "beta"].map(async (name) => {
				const folder = join(directory, name)
				await mkdir(folder)
				await run("git", ["init", "-q", folder])
				await run("git", ["-C", folder, "remote", "add", "origin", `https://example.test/team/${name}.git`])
				return folder
			}),
		)
		const desktop = async (cwd: string, input: object | "capture") => {
			const request = input === "capture" ? input : JSON.stringify(input)
			const { stdout } = await run("bun", [desktopFixture, cwd, directory, request])
			return JSON.parse(stdout)
		}
		const personal = "Use metric units in my summaries."
		const alphaRule = "Always target the staging branch for reviews."
		const betaRule = "Use the simulator for database tests."
		const vsPreference = "Prefer concise bullet lists in replies."
		const saved = await desktop(alpha, { type: "saveMemory", text: personal, scope: "user" })
		await desktop(alpha, { type: "saveMemory", text: alphaRule, scope: "repo" })

		const vscode = createMemoryServices({ listSessions: async () => [], readMessages: async () => [] })
		const vscodePrompt = async (cwd: string) => {
			const sessionId = randomUUID()
			await vscode.snapshots.prepare(sessionId, cwd)
			const selected = vscode.snapshots.retrieve(sessionId, "What conventions apply?")
			return [selected?.text, selected?.relevant].join("\n")
		}
		expect(await vscodePrompt(alpha)).toContain(alphaRule)
		const otherProject = await vscodePrompt(beta)
		expect(otherProject).toContain(personal)
		expect(otherProject).not.toContain(alphaRule)

		const session = { sessionId: randomUUID() } as CoreSessionConfig
		installMemory(session, beta, vscode)
		const save = session.extraTools?.find((tool) => tool.name === "save_memory")
		if (!save) throw new Error("VS Code did not install its memory tool")
		const context = { sessionId: session.sessionId, agentId: "test", iteration: 1, toolCallId: "save" }
		await save.execute({ text: vsPreference, scope: "user", type: "preference" }, context)
		await save.execute({ text: betaRule, scope: "repo", type: "convention", importance: "high" }, context)
		const desktopBeta = await desktop(beta, "capture")
		expect(desktopBeta.text + desktopBeta.relevant).toContain(betaRule)
		const desktopAlpha = await desktop(alpha, "capture")
		expect(desktopAlpha.text).toContain(vsPreference)
		expect(desktopAlpha.text + desktopAlpha.relevant).not.toContain(betaRule)

		const personalId = saved.entries[0].id
		const corrected = "Use METRIC units in my summaries."
		await vscode.store.edit(beta, personalId, { text: corrected })
		await expect(desktop(beta, { type: "removeMemory", entryId: personalId, expectedText: personal })).rejects.toThrow(
			/This memory changed/,
		)
		expect(await vscodePrompt(alpha)).toContain(corrected)
		await desktop(beta, { type: "removeMemory", entryId: personalId, expectedText: corrected })
		expect(await vscodePrompt(alpha)).not.toContain(corrected)
		expect(await vscodePrompt(alpha)).not.toContain(personal)
		await save.execute({ text: vsPreference, scope: "user", remove: true }, context)
		const afterForget = await desktop(alpha, "capture")
		expect(afterForget.text + afterForget.relevant).not.toContain(vsPreference)
		expect(afterForget.text + afterForget.relevant).toContain(alphaRule)
	} finally {
		vi.unstubAllEnvs()
		await rm(directory, { recursive: true, force: true })
	}
}, 60_000)
