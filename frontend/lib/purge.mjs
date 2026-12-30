// Remove every trace of one frontend-owned session from a Dirac home.
// Only ever called with the isolated home; the server refuses the live ~/.dirac.
// The agent normally deletes its own session data (session/delete); this is the
// belt-and-braces pass that also covers sessions whose agent can no longer be opened.

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { dataDir } from "./dirac-data.mjs"

function removePath(target) {
	try {
		fs.rmSync(target, { recursive: true, force: true })
		return true
	} catch {
		return false
	}
}

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"))
	} catch {
		return null
	}
}

function writeJson(file, value) {
	const temporary = `${file}.${process.pid}.tmp`
	fs.writeFileSync(temporary, JSON.stringify(value, null, 2))
	fs.renameSync(temporary, file)
}

function isPlainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

/**
 * @param {string} diracDir Dirac home to clean (must be the isolated one).
 * @param {string} sessionId
 * @returns {{ taskId: string | null, removed: string[] }}
 */
export function purgeSession(diracDir, sessionId) {
	const root = dataDir(diracDir)
	const removed = []

	const runtimeFile = path.join(root, "acp-session-runtime-configs", `${encodeURIComponent(sessionId)}.json`)
	const runtime = readJson(runtimeFile)

	const historyFile = path.join(root, "state", "taskHistory.json")
	const history = readJson(historyFile)
	const entry = Array.isArray(history) ? history.find((item) => item?.ulid === sessionId) : null
	const taskId = runtime?.taskId ?? entry?.id ?? null

	if (removePath(runtimeFile)) removed.push("runtime-config")

	// Update journals are named by the sha256 of the session id (see cli/src/acp/acp-session-updates.ts).
	const digest = crypto.createHash("sha256").update(sessionId).digest("hex")
	const updatesRoot = path.join(root, "acp-session-updates")
	for (const suffix of [".jsonl", ".json", ".jsonl.lock"]) {
		const target = path.join(updatesRoot, `${digest}${suffix}`)
		if (fs.existsSync(target) && removePath(target)) removed.push(`journal${suffix}`)
	}

	for (const name of ["acp-session-tasks.json", "acp-session-pins.json"]) {
		const file = path.join(root, name)
		const parsed = readJson(file)
		if (isPlainObject(parsed) && sessionId in parsed) {
			const copy = { ...parsed }
			delete copy[sessionId]
			writeJson(file, copy)
			removed.push(name)
		}
	}

	if (taskId && /^[\w.-]+$/.test(String(taskId))) {
		const tasksRoot = path.join(root, "tasks")
		for (const target of [path.join(tasksRoot, String(taskId)), path.join(tasksRoot, `${taskId}.lock`)]) {
			if (fs.existsSync(target) && removePath(target)) removed.push(path.basename(target))
		}
	}

	if (Array.isArray(history)) {
		const kept = history.filter((item) => item?.ulid !== sessionId)
		if (kept.length !== history.length) {
			writeJson(historyFile, kept)
			removed.push("task-history")
		}
	}

	return { taskId, removed }
}
