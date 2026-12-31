// Sessions sidebar: project groups, search, context menu, rename, new session/project dialogs.

import { api } from "./api.js"
import { $, basename, el, formatRelative, openModal, showContextMenu, toast } from "./util.js"
import { icon, setIcon } from "./icons.js"

export function initSessions(app) {
	const listEl = $("#session-list")
	const searchEl = $("#session-search")
	const menuBtn = $("#sessions-menu")
	const newSessionBtn = $("#new-session")
	const newProjectBtn = $("#new-project")
	const extensionsBtn = $("#open-extensions")

	const collapsed = new Set()
	let renamingId = null

	setIcon($("#sessions-icon"), "history")
	setIcon(menuBtn, "more")
	newSessionBtn.replaceChildren(icon("plus"), el("span", {}, "New"))
	newProjectBtn.replaceChildren(icon("folderPlus"), el("span", {}, "Project"))
	extensionsBtn.replaceChildren(icon("grid"), el("span", {}, "Extensions"))

	function groups() {
		const { sessions, projects, search, showArchived } = app.state
		const query = search.trim().toLowerCase()
		const map = new Map()
		for (const project of projects) {
			map.set(project.path, { path: project.path, name: project.name || basename(project.path), sessions: [] })
		}
		for (const session of sessions) {
			if (session.archived && !showArchived) continue
			const haystack = `${session.title} ${session.projectPath ?? ""}`.toLowerCase()
			if (query && !haystack.includes(query)) continue
			const key = session.projectPath ?? "(no project)"
			if (!map.has(key)) {
				map.set(key, { path: key, name: key === "(no project)" ? "No project" : basename(key), sessions: [] })
			}
			map.get(key).sessions.push(session)
		}
		return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
	}

	function sessionRow(session) {
		const meta = el("div", { class: "session-meta" }, formatRelative(session.updatedAt))
		if (session.archived) meta.append(el("span", { class: "badge archived" }, "archived"))
		const runtime = app.state.runtime?.[session.sessionId] ?? null
		const state = runtime?.error ? "error" : (session.busy ?? runtime?.busy) ? "running" : runtime && runtime.running === false ? "stopped" : null
		if (state) meta.append(el("span", { class: `badge state ${state}` }, state))

		return el(
			"div",
			{
				class: `session ${session.sessionId === app.state.activeSessionId ? "active" : ""}`,
				dataset: { sessionId: session.sessionId },
				onclick: () => app.openSession(session),
				oncontextmenu: (event) => {
					event.preventDefault()
					contextMenu(session, event.clientX, event.clientY)
				},
			},
			renamingId === session.sessionId ? renameInput(session) : el("div", { class: "session-title" }, session.title),
			meta,
		)
	}

	function renameInput(session) {
		const input = el("input", { class: "session-rename", type: "text", value: session.title })
		let done = false
		const commit = async (save) => {
			if (done) return
			done = true
			renamingId = null
			if (save && input.value.trim() && input.value.trim() !== session.title) {
				try {
					await api.post(`/api/sessions/${encodeURIComponent(session.sessionId)}/rename`, { title: input.value.trim() })
					toast("Session renamed")
				} catch (error) {
					toast(error.message, "error")
				}
			}
			await app.refreshState()
		}
		input.addEventListener("click", (event) => event.stopPropagation())
		input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") commit(true)
			if (event.key === "Escape") commit(false)
		})
		input.addEventListener("blur", () => commit(true))
		setTimeout(() => {
			input.focus()
			input.select()
		}, 0)
		return input
	}

	function contextMenu(session, x, y) {
		const items = [{ label: session.readOnly ? "Open (read-only)" : "Open", action: () => app.openSession(session) }]
		if (!session.readOnly) {
			items.push({
				label: "Rename…",
				action: () => {
					renamingId = session.sessionId
					render()
				},
			})
			items.push({
				label: session.archived ? "Unarchive" : "Archive",
				action: async () => {
					await api.post(`/api/sessions/${encodeURIComponent(session.sessionId)}/archive`, { archived: !session.archived })
					await app.refreshState()
				},
			})
		}
		items.push("sep")
		items.push({ label: "Copy as Markdown", action: () => copyMarkdown(session) })
		if (!session.readOnly) {
			items.push("sep")
			items.push({ label: "Delete…", danger: true, action: () => confirmDelete(session) })
		}
		showContextMenu(x, y, items)
	}

	async function copyMarkdown(session) {
		try {
			const markdown = await api.getText(
				`/api/sessions/${encodeURIComponent(session.sessionId)}/markdown?source=${session.source === "zed" ? "zed" : "frontend"}`,
			)
			try {
				await navigator.clipboard.writeText(markdown)
				toast("Session copied as Markdown")
			} catch {
				openModal({
					title: "Session Markdown",
					content: el("textarea", { style: "width:100%;height:50vh;font-family:var(--font-mono);font-size:12px", readonly: true }, markdown),
				})
			}
		} catch (error) {
			toast(error.message, "error")
		}
	}

	function confirmDelete(session) {
		const { close } = openModal({
			title: "Delete session",
			content: el("div", {}, `Delete “${session.title}”? This removes the session and its history from the frontend's Dirac home.`),
			footer: [
				el("button", { class: "btn ghost", onclick: () => close() }, "Cancel"),
				el(
					"button",
					{
						class: "btn danger",
						onclick: async () => {
							close()
							try {
								await api.delete(`/api/sessions/${encodeURIComponent(session.sessionId)}`)
								if (app.state.activeSessionId === session.sessionId) {
									app.state.activeSessionId = null
									app.chat.setSession(null)
								}
								toast("Session deleted")
							} catch (error) {
								toast(error.message, "error")
							}
							await app.refreshState()
						},
					},
					"Delete",
				),
			],
		})
	}

	function projectChoices() {
		const seen = new Map()
		for (const project of app.state.projects) seen.set(project.path, project.name || basename(project.path))
		for (const session of app.state.sessions) {
			if (session.source === "zed" || !session.projectPath) continue
			if (!seen.has(session.projectPath)) seen.set(session.projectPath, basename(session.projectPath))
		}
		return [...seen.entries()].map(([path, name]) => ({ path, name }))
	}

	function newSessionDialog() {
		const choices = projectChoices()
		if (!choices.length) {
			toast("Add a project folder first.")
			newProjectDialog()
			return
		}
		if (choices.length === 1) {
			app.createSession(choices[0].path)
			return
		}
		const { close } = openModal({
			title: "New session",
			content: el(
				"div",
				{},
				...choices.map((choice) =>
					el(
						"div",
						{
							class: "choice",
							onclick: () => {
								close()
								app.createSession(choice.path)
							},
						},
						el("span", {}, choice.name),
						el("span", { class: "path" }, choice.path),
					),
				),
				el("div", { class: "hint" }, "Sessions run in the project folder you pick."),
			),
		})
	}

	function newProjectDialog() {
		const input = el("input", { type: "text", placeholder: "D:\\path\\to\\project", spellcheck: "false" })
		const list = el("div", { class: "dir-list" })
		const status = el("div", { class: "hint" }, "Pick a folder below, or type a path and press Enter.")
		const active = app.state.sessions.find((entry) => entry.sessionId === app.state.activeSessionId)?.projectPath
		let current = active ?? app.state.projects.at(-1)?.path ?? ""

		async function browse(path) {
			try {
				const data = await api.get(`/api/fs/browse?path=${encodeURIComponent(path ?? "")}`)
				current = data.path
				input.value = data.path
				list.replaceChildren()
				const row = (label, path, className) =>
					el(
						"div",
						{
							class: `dir-row ${className}`,
							tabindex: "0",
							onclick: () => browse(path),
							onkeydown: (event) => {
								if (event.key === "Enter" || event.key === " ") {
									event.preventDefault()
									browse(path)
								}
							},
						},
						label,
					)
				if (data.drives?.length) {
					list.append(
						el(
							"div",
							{ class: "dir-drives" },
							...data.drives.map((drive) =>
								el("button", { type: "button", class: "dir-drive", onclick: () => browse(drive) }, drive.replace(/[\\/]$/, "")),
							),
						),
					)
				}
				if (data.parent) list.append(row(".. (up one level)", data.parent, "up"))
				for (const entry of data.entries) list.append(row(entry.name, entry.path, ""))
				status.textContent = `${data.entries.length} folders in ${data.path}`
			} catch (error) {
				status.textContent = error.message
			}
		}

		async function submit(path = input.value.trim()) {
			if (!path) {
				status.textContent = "Choose a folder first."
				return
			}
			try {
				await api.post("/api/projects", { path })
				toast("Project added")
				close()
				await app.refreshState()
			} catch (error) {
				status.textContent = error.message
			}
		}

		const { close } = openModal({
			title: "Add project folder",
			content: el("div", {}, el("div", { class: "row" }, input), list, status),
			footer: [
				el("button", { class: "btn ghost", onclick: () => close() }, "Cancel"),
				el("button", { class: "btn ghost", onclick: () => submit(current) }, "Use this folder"),
				el("button", { class: "btn primary", onclick: () => submit() }, "Add typed path"),
			],
		})
		input.addEventListener("keydown", (event) => {
			// Enter goes to the typed folder; the buttons are what add a project.
			if (event.key === "Enter") browse(input.value.trim())
		})
		browse(current)
	}

	function render() {
		// A refresh must not rebuild the row under a rename input that is being typed into,
		// but the render that first shows the input still has to run.
		if (renamingId && listEl.querySelector(".session-rename")) return
		listEl.replaceChildren()
		const all = groups()
		const visible = all.filter((group) => group.sessions.length || app.state.projects.some((project) => project.path === group.path))
		if (!visible.length) {
			listEl.append(el("div", { class: "session-empty" }, "No sessions yet. Add a project, then create a session."))
			return
		}
		for (const group of visible) {
			const isCollapsed = collapsed.has(group.path)
			const registered = app.state.projects.some((project) => project.path === group.path)
			const head = el(
				"div",
				{
					class: "group-head",
					title: group.path,
					oncontextmenu: (event) => {
						event.preventDefault()
						const items = [
							{ label: "New session in this project", action: () => app.createSession(group.path) },
							{ label: "Copy project path", action: () => navigator.clipboard?.writeText(group.path) },
						]
						if (registered) {
							items.push("sep")
							items.push({
								label: "Remove project",
								danger: true,
								action: async () => {
									try {
										await api.delete("/api/projects", { path: group.path })
										toast("Project removed. Its sessions stay in the list.")
										await app.refreshState()
									} catch (error) {
										toast(error.message, "error")
									}
								},
							})
						}
						showContextMenu(event.clientX, event.clientY, items)
					},
					onclick: () => {
						if (collapsed.has(group.path)) collapsed.delete(group.path)
						else collapsed.add(group.path)
						render()
					},
				},
				icon("chevronDown", "chev"),
				el("span", {}, group.name),
				el("span", { class: "group-count" }, String(group.sessions.length)),
			)
			const body = el("div", { class: "group-body" }, ...group.sessions.map(sessionRow))
			listEl.append(el("div", { class: `group ${isCollapsed ? "collapsed" : ""}` }, head, body))
		}
	}

	searchEl.addEventListener("input", () => {
		app.state.search = searchEl.value
		render()
	})
	menuBtn.addEventListener("click", (event) => {
		const rect = menuBtn.getBoundingClientRect()
		showContextMenu(rect.left, rect.bottom + 4, [
			{
				label: app.state.showArchived ? "Hide archived sessions" : "Show archived sessions",
				action: () => {
					app.state.showArchived = !app.state.showArchived
					localStorage.setItem("dirac.showArchived", app.state.showArchived ? "1" : "0")
					render()
				},
			},
			{ label: "Refresh list", action: () => app.refreshState() },
		])
		event.stopPropagation()
	})
	newSessionBtn.addEventListener("click", newSessionDialog)
	newProjectBtn.addEventListener("click", newProjectDialog)
	extensionsBtn.addEventListener("click", () => app.panels.openExtensions())

	app.sessions = { render }
}
