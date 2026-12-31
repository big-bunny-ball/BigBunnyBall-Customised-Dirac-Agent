// Read-only access to a Dirac data directory (isolated for our own sessions, live for
// read-only Zed sessions). Nothing here writes to a Dirac data directory.

import fs from "node:fs"
import path from "node:path"
import { samePath } from "./state.mjs"

export function dataDir(diracDir) {
	return path.join(diracDir, "data")
}

export function readTaskHistory(diracDir) {
	const file = path.join(dataDir(diracDir), "state", "taskHistory.json")
	try {
		if (!fs.existsSync(file)) return []
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
		return Array.isArray(parsed) ? parsed : []
	} catch {
		return []
	}
}

export function readRuntimeConfig(diracDir, sessionId) {
	const file = path.join(dataDir(diracDir), "acp-session-runtime-configs", `${encodeURIComponent(sessionId)}.json`)
	try {
		if (!fs.existsSync(file)) return null
		return JSON.parse(fs.readFileSync(file, "utf8"))
	} catch {
		return null
	}
}

function firstLine(text, max = 90) {
	if (typeof text !== "string") return null
	const line = text.replace(/\s+/g, " ").trim()
	if (!line) return null
	return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/**
 * Build the session list for one Dirac home.
 * @param {object} options
 * @param {string} options.diracDir
 * @param {"frontend"|"zed"} options.source
 * @param {Record<string, object>} [options.overrides]
 * @param {Array<{sessionId:string, cwd?:string, title?:string, running?:boolean}>} [options.inMemory]
 */
export function listSessions({ diracDir, source, overrides = {}, inMemory = [] }) {
	const byId = new Map()
	for (const entry of readTaskHistory(diracDir)) {
		const sessionId = entry.ulid
		if (!sessionId) continue
		const runtime = readRuntimeConfig(diracDir, sessionId)
		const override = overrides[sessionId] ?? {}
		const cwd = runtime?.cwd ?? entry.workspaceRootPath ?? entry.cwdOnTaskInitialization ?? null
		byId.set(sessionId, {
			sessionId,
			taskId: entry.id ?? runtime?.taskId ?? null,
			source,
			readOnly: source === "zed",
			title: override.title ?? firstLine(entry.task) ?? "Untitled session",
			cwd,
			projectPath: cwd ? path.resolve(cwd) : null,
			updatedAt: entry.ts ?? runtime?.createdAt ?? null,
			createdAt: runtime?.createdAt ?? null,
			size: entry.size ?? null,
			tokensIn: entry.tokensIn ?? null,
			tokensOut: entry.tokensOut ?? null,
			modelId: entry.modelId ?? null,
			archived: Boolean(override.archived),
			running: false,
		})
	}
	for (const session of inMemory) {
		const existing = byId.get(session.sessionId)
		const override = overrides[session.sessionId] ?? {}
		byId.set(session.sessionId, {
			sessionId: session.sessionId,
			taskId: existing?.taskId ?? null,
			source,
			readOnly: false,
			title: override.title ?? session.title ?? existing?.title ?? "Untitled session",
			cwd: session.cwd ?? existing?.cwd ?? null,
			projectPath: session.cwd ? path.resolve(session.cwd) : (existing?.projectPath ?? null),
			updatedAt: Date.now(),
			createdAt: existing?.createdAt ?? Date.now(),
			size: existing?.size ?? null,
			tokensIn: existing?.tokensIn ?? null,
			tokensOut: existing?.tokensOut ?? null,
			modelId: existing?.modelId ?? null,
			archived: Boolean(override.archived),
			running: Boolean(session.running),
			busy: Boolean(session.busy),
		})
	}
	return [...byId.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

/** Resolve the task directory for a session, following the runtime config. */
export function taskDirectory(diracDir, sessionId) {
	const runtime = readRuntimeConfig(diracDir, sessionId)
	if (!runtime?.taskId) return null
	const directory = path.join(dataDir(diracDir), "tasks", String(runtime.taskId))
	return fs.existsSync(directory) ? directory : null
}

function blocksToParts(content) {
	const parts = []
	for (const block of content ?? []) {
		if (!block || typeof block !== "object") continue
		if (block.type === "text") {
			if (block.text?.trim()) parts.push({ type: "text", text: block.text })
		} else if (block.type === "thinking") {
			if (block.thinking?.trim()) parts.push({ type: "thinking", text: block.thinking })
		} else if (block.type === "tool_use") {
			parts.push({ type: "tool_use", name: block.name, input: block.input })
		} else if (block.type === "tool_result") {
			const raw = typeof block.content === "string" ? block.content : JSON.stringify(block.content)
			parts.push({ type: "tool_result", text: raw })
		}
	}
	return parts
}

/** Read the persisted API conversation for a session (baseline first, then appended messages). */
export function readTranscript(diracDir, sessionId) {
	const directory = taskDirectory(diracDir, sessionId)
	if (!directory) return []
	const messages = []
	const files = ["api_conversation_history.baseline.jsonl", "api_conversation_history.jsonl"]
	for (const name of files) {
		const file = path.join(directory, name)
		if (!fs.existsSync(file)) continue
		let raw
		try {
			raw = fs.readFileSync(file, "utf8")
		} catch {
			continue
		}
		for (const line of raw.split("\n")) {
			const trimmed = line.trim()
			if (!trimmed) continue
			let entry
			try {
				entry = JSON.parse(trimmed)
			} catch {
				continue
			}
			if (entry.type === "baseline") continue
			const message = entry.message
			if (!message?.role) continue
			const parts = blocksToParts(message.content)
			if (!parts.length) continue
			messages.push({ role: message.role, ts: message.ts ?? null, parts })
		}
	}
	return messages
}

function fence(text, language = "") {
	return `\`\`\`${language}\n${text}\n\`\`\``
}

/** The respond tool answers with `{ "body": "…" }`; that text is already shown from the call. */
function isRespondResult(text) {
	try {
		const parsed = JSON.parse(text)
		return Boolean(parsed && typeof parsed === "object" && typeof parsed.body === "string" && Object.keys(parsed).length === 1)
	} catch {
		return false
	}
}

export function transcriptToMarkdown(session, messages) {
	const lines = [`# ${session.title}`, ""]
	if (session.cwd) lines.push(`- Project: \`${session.cwd}\``)
	if (session.updatedAt) lines.push(`- Updated: ${new Date(session.updatedAt).toISOString()}`)
	lines.push("")
	let pendingRespond = null
	for (const message of messages) {
		let lastProse = null
		if (message.role !== "user") pendingRespond = null
		const body = []
		for (const part of message.parts) {
			if (part.type === "text") {
				const text = part.text.replace(/^<task>\s*|\s*<\/task>$/g, "").trim()
				if (text && text !== lastProse) body.push(text, "")
				if (message.role !== "user") lastProse = text || lastProse
			} else if (part.type === "thinking") {
				body.push("> (thinking)", ">", ...part.text.split("\n").map((l) => `> ${l}`), "")
			} else if (part.type === "tool_use") {
				if (part.name === "respond") {
					const text = String(part.input?.text ?? "").trim()
					if (text && text !== lastProse) body.push(text, "")
					lastProse = text || lastProse
					pendingRespond = text || pendingRespond
					continue
				}
				body.push(`**Tool: ${part.name}**`, "", fence(JSON.stringify(part.input ?? {}, null, 2), "json"), "")
			} else if (part.type === "tool_result") {
				const text = String(part.text ?? "")
				if (isRespondResult(text) || (pendingRespond && text.trim() === pendingRespond)) continue
				body.push(fence(text.slice(0, 4000)), "")
			}
		}
		if (body.length) lines.push(message.role === "user" ? "## User" : "## Assistant", "", ...body)
	}
	return `${lines.join("\n").trim()}\n`
}

export function groupByProject(sessions) {
	const groups = new Map()
	for (const session of sessions) {
		const key = session.projectPath ?? "(no project)"
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key).push(session)
	}
	return groups
}

export function isInside(parent, child) {
	const resolvedParent = path.resolve(parent)
	const resolvedChild = path.resolve(child)
	if (samePath(resolvedParent, resolvedChild)) return true
	const relative = path.relative(resolvedParent, resolvedChild)
	return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative)
}
