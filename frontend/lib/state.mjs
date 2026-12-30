// Frontend-owned state: registered projects and per-session overrides (title, archived).
// Stored outside the repo, inside the isolated Dirac home.

import fs from "node:fs"
import path from "node:path"
import { FRONTEND_STATE_FILE, ISOLATED_DIRAC_DIR } from "./env.mjs"

const DEFAULT_STATE = { version: 1, projects: [], sessions: {} }

export function readState() {
	try {
		if (!fs.existsSync(FRONTEND_STATE_FILE)) return structuredClone(DEFAULT_STATE)
		const parsed = JSON.parse(fs.readFileSync(FRONTEND_STATE_FILE, "utf8"))
		return { ...structuredClone(DEFAULT_STATE), ...parsed }
	} catch {
		return structuredClone(DEFAULT_STATE)
	}
}

export function writeState(state) {
	fs.mkdirSync(ISOLATED_DIRAC_DIR, { recursive: true })
	const temporary = `${FRONTEND_STATE_FILE}.${process.pid}.tmp`
	fs.writeFileSync(temporary, JSON.stringify(state, null, 2))
	fs.renameSync(temporary, FRONTEND_STATE_FILE)
}

export function normalizeProjectPath(input) {
	if (typeof input !== "string" || !input.trim()) throw new Error("A project path is required")
	const resolved = path.resolve(input.trim().replace(/^["']|["']$/g, ""))
	if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
		throw new Error(`Not a directory: ${resolved}`)
	}
	return resolved
}

export function addProject(input) {
	const projectPath = normalizeProjectPath(input)
	const state = readState()
	if (!state.projects.some((p) => samePath(p.path, projectPath))) {
		state.projects.push({ path: projectPath, name: path.basename(projectPath), addedAt: Date.now() })
		writeState(state)
	}
	return state.projects
}

export function removeProject(input) {
	const projectPath = normalizeProjectPath(input)
	const state = readState()
	state.projects = state.projects.filter((p) => !samePath(p.path, projectPath))
	writeState(state)
	return state.projects
}

export function setSessionOverride(sessionId, patch) {
	const state = readState()
	state.sessions[sessionId] = { ...(state.sessions[sessionId] ?? {}), ...patch }
	writeState(state)
	return state.sessions[sessionId]
}

export function removeSessionOverride(sessionId) {
	const state = readState()
	if (!(sessionId in state.sessions)) return
	delete state.sessions[sessionId]
	writeState(state)
}

export function samePath(a, b) {
	if (!a || !b) return false
	const left = path.resolve(a)
	const right = path.resolve(b)
	return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right
}
