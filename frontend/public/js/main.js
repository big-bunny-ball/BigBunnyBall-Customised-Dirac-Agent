// Application bootstrap: shared state, pane toggles, SSE event routing.

import { api, connectEvents } from "./api.js"
import { initChat } from "./chat.js"
import { initPanels } from "./panels.js"
import { initSessions } from "./sessions.js"
import { $, basename, el, toast } from "./util.js"

const state = {
	projects: [],
	sessions: [],
	activeSessionId: null,
	runtime: {},
	search: "",
	showArchived: localStorage.getItem("dirac.showArchived") === "1",
	openFiles: [],
	activeFile: null,
	commands: [],
	connected: false,
	panes: {
		sessions: localStorage.getItem("dirac.pane.sessions") !== "0",
		editor: localStorage.getItem("dirac.pane.editor") !== "0",
		files: localStorage.getItem("dirac.pane.files") !== "0",
	},
}

const app = { state, api }
const panesEl = $("#panes")

app.togglePane = (name, force) => {
	const value = force ?? !state.panes[name]
	state.panes[name] = value
	panesEl.dataset[name] = value ? "1" : "0"
	localStorage.setItem(`dirac.pane.${name}`, value ? "1" : "0")
	$(`#toggle-${name}`).classList.toggle("off", !value)
}

app.updateStatusPill = () => {
	const pill = $("#status-pill")
	const session = state.sessions.find((entry) => entry.sessionId === state.activeSessionId)
	let tone = "idle"
	let label = "idle"
	if (!state.connected) {
		tone = "offline"
		label = "reconnecting"
	} else if (!session) {
		label = "no session"
	} else if (session.readOnly) {
		label = "read-only"
	} else {
		const runtime = state.runtime[session.sessionId] ?? {}
		if (runtime.busy) {
			tone = "busy"
			label = "working"
		} else if (runtime.running) {
			tone = "running"
			label = "ready"
		} else {
			tone = "offline"
			label = "stopped"
		}
	}
	pill.dataset.state = tone
	pill.textContent = label
}

function renderCrumbs() {
	const crumbs = $("#crumbs")
	crumbs.innerHTML = ""
	const session = state.sessions.find((entry) => entry.sessionId === state.activeSessionId)
	if (!session) return
	if (session.projectPath) {
		crumbs.append(el("span", {}, basename(session.projectPath)), el("span", { class: "sep" }, "/"))
	}
	crumbs.append(el("span", {}, session.title))
}

app.refreshState = async () => {
	try {
		const snapshot = await api.get("/api/state")
		state.projects = snapshot.projects
		state.sessions = snapshot.sessions
		app.sessions.render()
		const active = state.sessions.find((entry) => entry.sessionId === state.activeSessionId)
		if (active) app.chat.renderHead(active)
		renderCrumbs()
		app.updateStatusPill()
	} catch (error) {
		toast(`Could not load state: ${error.message}`, "error")
	}
}

app.updateSessionTitle = (sessionId, title) => {
	const session = state.sessions.find((entry) => entry.sessionId === sessionId)
	if (!session) return
	session.title = title
	app.sessions.render()
	if (sessionId === state.activeSessionId) {
		app.chat.renderHead(session)
		renderCrumbs()
	}
}

app.ensureSessionOpen = async (session) => {
	const runtime = (state.runtime[session.sessionId] ??= {})
	if (runtime.running) return
	const summary = await api.post(`/api/sessions/${encodeURIComponent(session.sessionId)}/open`, {
		cwd: session.projectPath,
	})
	runtime.running = true
	runtime.busy = false
	app.chat.setConfigOptions(summary.configOptions ?? [])
	if (summary.usage) app.chat.setUsage(summary.usage)
	// Let replayed history land before new input is appended.
	await new Promise((resolve) => setTimeout(resolve, 250))
	app.chat.flushTurnDivider()
}

app.openSession = async (session) => {
	state.activeSessionId = session.sessionId
	app.sessions.render()
	app.chat.setSession(session)
	app.panels.setRoot(session.projectPath)
	renderCrumbs()
	app.updateStatusPill()
	if (session.readOnly) {
		try {
			await app.chat.loadTranscript(session)
		} catch (error) {
			app.chat.add({ kind: "notice", error: true, text: error.message })
		}
		return
	}
	try {
		await app.ensureSessionOpen(session)
	} catch (error) {
		app.chat.add({ kind: "notice", error: true, text: `Could not open the session: ${error.message}` })
	}
	app.updateStatusPill()
}

app.createSession = async (projectPath) => {
	try {
		const summary = await api.post("/api/sessions", { projectPath })
		state.runtime[summary.sessionId] = { running: true, busy: false }
		await app.refreshState()
		const session = state.sessions.find((entry) => entry.sessionId === summary.sessionId) ?? {
			sessionId: summary.sessionId,
			title: "New session",
			projectPath,
			source: "frontend",
			readOnly: false,
			archived: false,
		}
		await app.openSession(session)
		app.chat.setConfigOptions(summary.configOptions ?? [])
		$("#prompt").focus()
	} catch (error) {
		toast(error.message, "error")
	}
}

app.reopenActiveSession = () => {
	const session = state.sessions.find((entry) => entry.sessionId === state.activeSessionId)
	if (!session) return
	state.runtime[session.sessionId] = { ...(state.runtime[session.sessionId] ?? {}), running: false }
	app.openSession(session)
}

initChat(app)
initPanels(app)
initSessions(app)

for (const name of ["sessions", "editor", "files"]) {
	app.togglePane(name, state.panes[name])
	$(`#toggle-${name}`).addEventListener("click", () => app.togglePane(name))
}

let refreshTimer = null
function scheduleRefresh() {
	clearTimeout(refreshTimer)
	refreshTimer = setTimeout(() => app.refreshState(), 300)
}

function onEvent(event) {
	switch (event.type) {
		case "session_update":
			app.chat.handleUpdate(event.sessionId, event.update)
			break
		case "permission_request":
			app.chat.handlePermissionRequest(event)
			break
		case "permission_resolved":
			app.chat.handlePermissionResolved(event)
			break
		case "prompt_done":
			app.chat.handlePromptDone(event)
			scheduleRefresh()
			break
		case "prompt_error":
			app.chat.handlePromptError(event)
			break
		case "agent_exit": {
			const runtime = (state.runtime[event.sessionId] ??= {})
			runtime.running = false
			runtime.busy = false
			app.chat.handleAgentExit(event)
			app.updateStatusPill()
			break
		}
		case "status": {
			const runtime = (state.runtime[event.sessionId] ??= {})
			runtime.running = event.running
			runtime.busy = event.busy
			if (event.sessionId === state.activeSessionId) app.chat.setBusy(Boolean(event.busy))
			app.updateStatusPill()
			break
		}
		case "config":
			if (event.sessionId === state.activeSessionId) app.chat.setConfigOptions(event.configOptions ?? [])
			break
		case "sessions_changed":
			scheduleRefresh()
			break
		default:
			break
	}
}

connectEvents(onEvent, (connected) => {
	state.connected = connected
	app.updateStatusPill()
	if (connected) scheduleRefresh()
})

app.chat.setSession(null)
app.refreshState()
