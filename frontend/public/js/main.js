// Application bootstrap: shared state, panes, theme, SSE routing and the HUD layer.

import { api, connectEvents } from "./api.js"
import { initChat } from "./chat.js"
import { initHud } from "./hud.js"
import { handleMarkdownClick } from "./markdown.js"
import { initTooltips } from "./tooltip.js"
import { initSettings } from "./settings.js"
import { initPanels } from "./panels.js"
import { initSessions } from "./sessions.js"
import { $, basename, el, setToastHook, showContextMenu, toast } from "./util.js"
import { brandMark, setIcon } from "./icons.js"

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
	theme: localStorage.getItem("dirac.theme") === "zed" ? "zed" : "hud",
	chatExpanded: localStorage.getItem("dirac.chatExpanded") === "1",
	panes: {
		sessions: localStorage.getItem("dirac.pane.sessions") !== "0",
		editor: localStorage.getItem("dirac.pane.editor") !== "0",
		files: localStorage.getItem("dirac.pane.files") !== "0",
	},
}

const app = { state, api }
const panesEl = $("#panes")
const WIDTH_VARIABLES = { sessions: "--w-sessions", editor: "--w-editor", files: "--w-files" }

// ------------------------------------------------------------------ theme + panes
function applyTheme(theme) {
	state.theme = theme
	document.documentElement.dataset.theme = theme
	localStorage.setItem("dirac.theme", theme)
	const button = $("#toggle-theme")
	setIcon(button, theme === "hud" ? "sun" : "bolt")
	button.title = theme === "hud" ? "Switch to the calm Zed-like theme" : "Switch to the HUD theme"
	app.hud?.setTheme(theme)
}

app.togglePane = (name, force) => {
	const value = force ?? !state.panes[name]
	state.panes[name] = value
	panesEl.dataset[name] = value ? "1" : "0"
	localStorage.setItem(`dirac.pane.${name}`, value ? "1" : "0")
	$(`#toggle-${name}`).classList.toggle("off", !value)
}

function setChatExpanded(value) {
	state.chatExpanded = value
	panesEl.dataset.chat = value ? "expanded" : "normal"
	localStorage.setItem("dirac.chatExpanded", value ? "1" : "0")
	const button = $("#toggle-chat-expand")
	button.classList.toggle("active", value)
	setIcon(button, value ? "collapse" : "expand")
	button.title = value ? "Restore the panes (Ctrl+Shift+E)" : "Expand chat (Ctrl+Shift+E)"
}

function applyStoredWidths() {
	for (const [name, variable] of Object.entries(WIDTH_VARIABLES)) {
		const stored = Number(localStorage.getItem(`dirac.width.${name}`))
		if (stored > 120) document.documentElement.style.setProperty(variable, `${stored}px`)
	}
}

function initResizers() {
	for (const handle of document.querySelectorAll(".resizer")) {
		handle.addEventListener("pointerdown", (event) => {
			const name = handle.dataset.resize
			const pane = $(`#pane-${name}`)
			if (!name || !pane) return
			event.preventDefault()
			handle.setPointerCapture(event.pointerId)
			handle.classList.add("dragging")
			document.body.classList.add("resizing")
			const startX = event.clientX
			const startWidth = pane.getBoundingClientRect().width
			const variable = WIDTH_VARIABLES[name]
			const onMove = (move) => {
				const delta = move.clientX - startX
				// A pane that sits to the right of its handle shrinks when the handle moves right.
				const paneOnRight = pane.getBoundingClientRect().left > handle.getBoundingClientRect().left
				const width = paneOnRight ? startWidth - delta : startWidth + delta
				const clamped = Math.max(180, Math.min(Math.round(window.innerWidth * 0.6), Math.round(width)))
				document.documentElement.style.setProperty(variable, `${clamped}px`)
			}
			const onUp = () => {
				handle.removeEventListener("pointermove", onMove)
				handle.removeEventListener("pointerup", onUp)
				handle.classList.remove("dragging")
				document.body.classList.remove("resizing")
				localStorage.setItem(`dirac.width.${name}`, String(Math.round(pane.getBoundingClientRect().width)))
			}
			handle.addEventListener("pointermove", onMove)
			handle.addEventListener("pointerup", onUp)
		})
	}
}

// ------------------------------------------------------------------ chrome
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
	crumbs.replaceChildren()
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

// ------------------------------------------------------------------ sessions
app.ensureSessionOpen = async (session) => {
	const runtime = (state.runtime[session.sessionId] ??= {})
	if (runtime.running) return null
	const summary = await api.post(`/api/sessions/${encodeURIComponent(session.sessionId)}/open`, { cwd: session.projectPath })
	runtime.running = true
	runtime.busy = Boolean(summary.busy)
	app.chat.setConfigOptions(summary.configOptions ?? [])
	if (summary.usage) app.chat.setUsage(summary.usage)
	return summary
}

app.openSession = async (session) => {
	const runtime = (state.runtime[session.sessionId] ??= {})
	if (!session.readOnly && runtime.running && app.chat.currentSessionId === session.sessionId && app.chat.hasContent()) {
		// Already showing this session: keep the mounted transcript and any live turn.
		app.sessions.render()
		app.updateStatusPill()
		return
	}
	state.activeSessionId = session.sessionId
	app.sessions.render()
	app.chat.setSession(session)
	app.panels.setRoot(session.projectPath)
	renderCrumbs()
	app.updateStatusPill()
	const stale = () => state.activeSessionId !== session.sessionId
	try {
		if (session.readOnly) {
			await app.chat.loadTranscript(session)
			return
		}
		const summary = await app.ensureSessionOpen(session)
		if (stale()) return
		// Sessions this page already has open return no summary, so restore the bar from the runtime cache.
		app.chat.setConfigOptions(runtime.configOptions ?? [])
		if (runtime.usage) app.chat.setUsage(runtime.usage)
		app.chat.setBusy(Boolean(runtime.busy))
		// A session that is already open in this page hydrates from disk below, like a resumed one.
		if (summary?.openedWith === "load") {
			// The agent replayed its history over the update stream; let it build the transcript.
			await app.chat.waitForQuiet(350)
			if (stale()) return
			app.chat.flushTurnDivider()
		} else {
			// session/resume restores the context without replay, so the UI hydrates from disk.
			// The same applies when reopening a session this page already has open.
			await app.chat.loadTranscript(session)
		}
	} catch (error) {
		app.chat.add({ kind: "notice", error: true, text: `Could not open the session: ${error.message}` })
	} finally {
		app.updateStatusPill()
	}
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

// ------------------------------------------------------------------ events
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
		case "prompt_done": {
			const runtime = (state.runtime[event.sessionId] ??= {})
			runtime.error = false
			app.chat.handlePromptDone(event)
			break
		}
			scheduleRefresh()
			break
		case "prompt_error": {
			const runtime = (state.runtime[event.sessionId] ??= {})
			runtime.error = true
			app.chat.handlePromptError(event)
			break
		}
			break
		case "agent_exit": {
			const runtime = (state.runtime[event.sessionId] ??= {})
			runtime.running = false
			runtime.busy = false
			runtime.error = event.reason !== "restart"
			app.chat.handleAgentExit(event)
			app.updateStatusPill()
			// A deliberate reload (settings or extensions) brings the session straight back.
			if (event.reason === "restart" && event.sessionId === state.activeSessionId) {
				setTimeout(() => app.reopenActiveSession(), 300)
			}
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
		case "extensions_changed":
			if (!$("#ext-window").hidden) app.panels.loadExtensions()
			break
		default:
			break
	}
}

// ------------------------------------------------------------------ boot
const hud = initHud()
app.hud = hud
initTooltips()
initSettings(app)

$(".topbar")?.addEventListener("contextmenu", (event) => {
	event.preventDefault()
	const session = state.sessions.find((entry) => entry.sessionId === state.activeSessionId)
	const project = session?.projectPath ?? null
	const items = []
	if (project) {
		items.push({ label: "Copy project path", action: () => navigator.clipboard?.writeText(project) })
		items.push({
			label: "Reveal project in file explorer",
			action: () => api.post("/api/fs/reveal", { path: project }).catch((error) => toast(error.message, "error")),
		})
		items.push({ label: "New session in this project", action: () => app.createSession(project) })
		items.push("sep")
	}
	items.push({ label: "Close all preview tabs", action: () => app.panels?.closeAllFiles?.() })
	items.push("sep")
	items.push({ label: "Toggle sessions pane", action: () => app.togglePane("sessions") })
	items.push({ label: "Toggle editor pane", action: () => app.togglePane("editor") })
	items.push({ label: "Toggle files pane", action: () => app.togglePane("files") })
	items.push({ label: state.chatExpanded ? "Restore chat width" : "Expand chat", action: () => setChatExpanded(!state.chatExpanded) })
	items.push("sep")
	items.push({ label: "Switch theme", action: () => applyTheme(state.theme === "hud" ? "zed" : "hud") })
	items.push({ label: "Open settings", action: () => $("#settings-btn")?.click() })
	items.push({ label: "Reload the page", action: () => location.reload() })
	showContextMenu(event.clientX, event.clientY, items)
})
$("#brand-mark")?.replaceChildren(brandMark())
setToastHook((node) => hud.toast(node))
applyTheme(state.theme)

initChat(app)
initPanels(app)
initSessions(app)

setIcon($("#toggle-sessions"), "sidebar")
setIcon($("#toggle-editor"), "code")
setIcon($("#toggle-files"), "folder")
for (const name of ["sessions", "editor", "files"]) {
	app.togglePane(name, state.panes[name])
	$(`#toggle-${name}`).addEventListener("click", () => app.togglePane(name))
}
setChatExpanded(state.chatExpanded)
$("#toggle-chat-expand").addEventListener("click", () => setChatExpanded(!state.chatExpanded))
$("#toggle-theme").addEventListener("click", () => applyTheme(state.theme === "hud" ? "zed" : "hud"))

applyStoredWidths()
initResizers()

// The editor pane only earns its space once a file is open.
if (!state.openFiles.length) app.togglePane("editor", false)

document.addEventListener("click", handleMarkdownClick)
document.addEventListener("keydown", (event) => {
	if (!(event.ctrlKey || event.metaKey)) return
	const key = event.key.toLowerCase()
	if (key === "b" && !event.shiftKey) {
		event.preventDefault()
		app.togglePane("sessions")
	} else if (key === "j" && !event.shiftKey) {
		event.preventDefault()
		app.togglePane("editor")
	} else if (key === "e" && event.shiftKey) {
		event.preventDefault()
		setChatExpanded(!state.chatExpanded)
	} else if (key === "f" && event.shiftKey) {
		event.preventDefault()
		app.togglePane("files")
	}
})

connectEvents(onEvent, (connected) => {
	state.connected = connected
	app.updateStatusPill()
	if (connected) scheduleRefresh()
})

app.chat.setSession(null)
app.refreshState()

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {})
