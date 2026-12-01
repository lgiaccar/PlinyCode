import type { ClineMessage } from "@shared/ExtensionMessage"
import type { MemoryProposal } from "@shared/memory-proposal"
import { describe, expect, it } from "vitest"
import {
	canRestoreWorkspaceFromMessage,
	filterVisibleMessages,
	getTurnBoundaryLabels,
	groupLowStakesTools,
	isToolGroup,
	isUserTurnStart,
} from "./messageUtils"

const createTextMessage = (ts: number, text: string): ClineMessage => ({
	type: "say",
	say: "text",
	text,
	ts,
})

const createToolMessage = (ts: number, tool: string): ClineMessage => ({
	type: "say",
	say: "tool",
	text: JSON.stringify({ tool, path: "src/file.ts" }),
	ts,
})

const createReasoningMessage = (ts: number, text: string): ClineMessage => ({
	type: "say",
	say: "reasoning",
	text,
	ts,
})

const createUserFeedbackMessage = (ts: number, text: string): ClineMessage => ({
	type: "say",
	say: "user_feedback",
	text,
	ts,
})

const createTaskMessage = (ts: number, text: string): ClineMessage => ({
	type: "say",
	say: "task",
	text,
	ts,
})

const createAskMessage = (
	ts: number,
	ask: "followup" | "plan_mode_respond",
	options: string[],
	selected?: string,
): ClineMessage => ({
	type: "ask",
	ask,
	text: JSON.stringify(
		ask === "followup" ? { question: "Pick one", options, selected } : { response: "Pick one", options, selected },
	),
	ts,
})

describe("filterVisibleMessages", () => {
	const proposal: MemoryProposal = {
		id: "proposal-1",
		conversationId: "conversation-1",
		status: "pending",
		items: [{ id: "item-1", scope: "repo", text: "Use Bun", importance: "normal" }],
	}
	const memoryMessage = (status: MemoryProposal["status"]): ClineMessage => ({
		ts: 2,
		type: "say",
		say: "memory_proposal",
		text: JSON.stringify({ ...proposal, status }),
	})

	it("removes a dismissed memory card while preserving surrounding messages and history", () => {
		const before = createTextMessage(1, "Finished editing")
		const pending = memoryMessage("pending")
		const after = createUserFeedbackMessage(3, "Next task")
		expect(filterVisibleMessages([before, pending, after])).toEqual([before, pending, after])

		const history = [before, memoryMessage("dismissed"), after]
		expect(filterVisibleMessages(history)).toEqual([before, after])
		expect(filterVisibleMessages(JSON.parse(JSON.stringify(history)))).toEqual([before, after])
		expect(history).toHaveLength(3)
	})

	it.each(["pending", "saving", "saved"] as const)("keeps %s memory cards visible", (status) => {
		const message = memoryMessage(status)
		expect(filterVisibleMessages([message])).toEqual([message])
	})

	it("keeps malformed memory proposals available to the row's error handling", () => {
		const message = { ...memoryMessage("pending"), text: "invalid JSON" }
		expect(filterVisibleMessages([message])).toEqual([message])
	})

	it("hides exact user feedback echoes for selected follow-up options", () => {
		const askMessage = createAskMessage(1, "followup", ["Use this", "Use that"], "Use this")
		const visible = filterVisibleMessages([askMessage, createUserFeedbackMessage(2, "Use this")])

		expect(visible).toEqual([askMessage])
	})

	it("hides exact option echoes when selected has not been persisted on the ask row yet", () => {
		const askMessage = createAskMessage(1, "followup", ["Use this", "Use that"])
		const visible = filterVisibleMessages([askMessage, createUserFeedbackMessage(2, "Use this")])

		expect(visible).toEqual([askMessage])
	})

	it("hides exact user feedback echoes for plan-mode response options", () => {
		const askMessage = createAskMessage(1, "plan_mode_respond", ["Plan it", "Do it"], "Plan it")
		const visible = filterVisibleMessages([askMessage, createUserFeedbackMessage(2, "Plan it")])

		expect(visible).toEqual([askMessage])
	})

	it("keeps custom user feedback that extends a selected option", () => {
		const askMessage = createAskMessage(1, "followup", ["Use this", "Use that"], "Use this")
		const userMessage = createUserFeedbackMessage(2, "Use this: include tests")
		const visible = filterVisibleMessages([askMessage, userMessage])

		expect(visible).toEqual([askMessage, userMessage])
	})

	it("keeps exact option feedback when it includes attachments", () => {
		const askMessage = createAskMessage(1, "followup", ["Use this", "Use that"], "Use this")
		const userMessage: ClineMessage = {
			...createUserFeedbackMessage(2, "Use this"),
			images: ["data:image/png;base64,abc"],
		}
		const visible = filterVisibleMessages([askMessage, userMessage])

		expect(visible).toEqual([askMessage, userMessage])
	})
})

describe("turn boundaries", () => {
	it("labels real follow-ups and side questions across tool answers and progress rows", () => {
		const followUp = createUserFeedbackMessage(4, "second prompt")
		const sideQuestion = { ...createUserFeedbackMessage(8, "quick question"), offTheRecord: true }
		const rows: (ClineMessage | ClineMessage[])[] = [
			createTextMessage(2, "answer"),
			createAskMessage(3, "followup", ["yes"]),
			{ ...createUserFeedbackMessage(3.5, "yes"), answersTool: true },
			followUp,
			[createToolMessage(5, "readFile")],
			{ ts: 6, type: "say", say: "task_progress", text: "working" },
			{ ...createUserFeedbackMessage(7, "approved"), answersTool: true },
			createUserFeedbackMessage(7.5, "[CI WATCHER] passed"),
			sideQuestion,
		]
		expect(getTurnBoundaryLabels(rows)).toEqual([
			undefined,
			undefined,
			undefined,
			"Follow-up 2",
			undefined,
			undefined,
			undefined,
			undefined,
			"Side question 3",
		])
		expect(isUserTurnStart(followUp)).toBe(true)
		expect(isUserTurnStart(rows[2] as ClineMessage)).toBe(false)
		expect(isUserTurnStart(createAskMessage(9, "followup", []))).toBe(false)
		expect(isUserTurnStart(createUserFeedbackMessage(10, "[CI WATCHER] result"))).toBe(false)
	})
})

describe("canRestoreWorkspaceFromMessage", () => {
	it("allows restore for user messages that start runs, but not ask answers", () => {
		const messages = [
			createTaskMessage(1, "start"),
			createAskMessage(2, "followup", ["src/index.ts"]),
			createTextMessage(3, "Which file should I inspect?"),
			createUserFeedbackMessage(4, "src/index.ts"),
			createUserFeedbackMessage(5, "next task"),
		]

		expect(canRestoreWorkspaceFromMessage(messages, 1)).toBe(true)
		expect(canRestoreWorkspaceFromMessage(messages, 4)).toBe(false)
		expect(canRestoreWorkspaceFromMessage(messages, 5)).toBe(true)
		expect(canRestoreWorkspaceFromMessage(messages, 999)).toBe(false)
	})
})

describe("groupLowStakesTools", () => {
	it("keeps text that arrives after a low-stakes tool group by finalizing the group first", () => {
		const grouped = groupLowStakesTools([
			createTextMessage(1, "Initial text"),
			createToolMessage(2, "readFile"),
			createTextMessage(3, "Post-tool summary text"),
		])

		expect(grouped).toHaveLength(3)
		expect(grouped[0]).toMatchObject({ type: "say", say: "text", text: "Initial text" })
		expect(isToolGroup(grouped[1])).toBe(true)
		expect(grouped[2]).toMatchObject({ type: "say", say: "text", text: "Post-tool summary text" })
	})

	it("keeps text when no low-stakes tool group is active", () => {
		const grouped = groupLowStakesTools([
			createTextMessage(1, "Initial text"),
			createToolMessage(2, "editedExistingFile"),
			createTextMessage(3, "Follow-up text"),
		])

		expect(grouped).toHaveLength(3)
		expect(grouped[0]).toMatchObject({ type: "say", say: "text", text: "Initial text" })
		expect(grouped[1]).toMatchObject({ type: "say", say: "tool" })
		expect(grouped[2]).toMatchObject({ type: "say", say: "text", text: "Follow-up text" })
	})

	it("keeps standalone reasoning when no low-stakes tool group follows", () => {
		const grouped = groupLowStakesTools([
			createReasoningMessage(1, "Thinking through options"),
			createTextMessage(2, "Answer text"),
		])

		expect(grouped).toHaveLength(2)
		expect(grouped[0]).toMatchObject({ type: "say", say: "reasoning", text: "Thinking through options" })
		expect(grouped[1]).toMatchObject({ type: "say", say: "text", text: "Answer text" })
	})

	it("keeps standalone reasoning before a non-low-stakes tool", () => {
		const grouped = groupLowStakesTools([
			createReasoningMessage(1, "Thinking through options"),
			createToolMessage(2, "editedExistingFile"),
		])

		expect(grouped).toHaveLength(2)
		expect(grouped[0]).toMatchObject({ type: "say", say: "reasoning", text: "Thinking through options" })
		expect(grouped[1]).toMatchObject({ type: "say", say: "tool" })
	})

	it("keeps reasoning visible when low-stakes tool group starts immediately after", () => {
		const grouped = groupLowStakesTools([createReasoningMessage(1, "Planning next read"), createToolMessage(2, "readFile")])

		expect(grouped).toHaveLength(2)
		expect(grouped[0]).toMatchObject({ type: "say", say: "reasoning", text: "Planning next read" })
		expect(isToolGroup(grouped[1])).toBe(true)
	})
})
