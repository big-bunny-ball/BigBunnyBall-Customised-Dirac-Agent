import { describe, expect, it } from "vitest"
import { DiracMessageType, type DiracMessage } from "@shared/ExtensionMessage"
import { journalCoversUserMessages } from "./DiracAgent.js"

function userMessage(text: string): DiracMessage {
	return {
		ts: 0,
		content: { type: DiracMessageType.MARKDOWN, role: "user", content: text },
	} as unknown as DiracMessage
}

function assistantMessage(text: string): DiracMessage {
	return {
		ts: 0,
		content: { type: DiracMessageType.MARKDOWN, role: "assistant", content: text },
	} as unknown as DiracMessage
}

function journalUserChunk(text: string, sequenceNumber: number) {
	return {
		kind: "session_update",
		sequenceNumber,
		update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } },
	} as any
}

function journalToolCall(sequenceNumber: number) {
	return {
		kind: "session_update",
		sequenceNumber,
		update: { sessionUpdate: "tool_call", toolCallId: "call-1", title: "Read", kind: "read", status: "completed" },
	} as any
}

describe("journalCoversUserMessages", () => {
	it("is false when nothing was persisted", () => {
		expect(journalCoversUserMessages([userMessage("hello")], [])).toBe(false)
	})

	it("is false when the journal is missing a user message", () => {
		const uiMessages = [userMessage("one"), userMessage("two")]
		const journal = [journalUserChunk("one", 1), journalToolCall(2)]
		expect(journalCoversUserMessages(uiMessages, journal)).toBe(false)
	})

	it("is true when every user message has a chunk", () => {
		const uiMessages = [userMessage("one"), userMessage("two")]
		const journal = [journalUserChunk("one", 1), journalToolCall(2), journalUserChunk("two", 3)]
		expect(journalCoversUserMessages(uiMessages, journal)).toBe(true)
	})

	it("only counts user markdown messages", () => {
		const uiMessages = [userMessage("one"), assistantMessage("reply")]
		const journal = [journalUserChunk("one", 1)]
		expect(journalCoversUserMessages(uiMessages, journal)).toBe(true)
	})

	it("is true for a session with no user messages", () => {
		expect(journalCoversUserMessages([assistantMessage("reply")], [journalToolCall(1)])).toBe(true)
	})
})
