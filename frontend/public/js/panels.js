// Side panes: workspace tree with themed icons, editor with code/preview modes, and the
// central extensions window (skills, tools, rules).

import { api } from "./api.js"
import { $, basename, el, formatDateTime, highlight, showContextMenu, toast } from "./util.js"
import { fileIcon, icon, loadFileIcons, setIcon } from "./icons.js"
import { renderMarkdown } from "./markdown.js"

export function initPanels(app) {
	const treeEl = $("#tree")
	const rootNameEl = $("#tree-root-name")
	const refreshBtn = $("#tree-refresh")
	const tabsEl = $("#tabs")
	const editorBody = $("#editor-body")
	const toolbar = $("#editor-toolbar")
	const mdMode = $("#md-mode")
	const extWindow = $("#ext-window")
	const extList = $("#ext-list")
	const extPreview = $("#ext-preview")
	const extFilters = $("#ext-filters")
	const extSearch = $("#ext-search")
	const extClose = $("#ext-close")
	const extFooter = $("#ext-footer")

	let rootPath = null
	let mdView = localStorage.getItem("dirac.mdView") === "preview" ? "preview" : "code"
	let extFilter = "all"
	let extQuery = ""
	let extData = null
	const rowsByPath = new Map()
	const ruleCache = new Map()
	let previewToken = 0

	setIcon($("#files-icon"), "folder")
	setIcon(refreshBtn, "refresh")
	setIcon(extClose, "close")
	loadFileIcons().then(() => {
		if (rootPath) refreshTree()
		renderTabs()
	})

	// ---------- file tree ----------
	async function listInto(path, container, depth) {
		const data = await api.get(`/api/fs/list?path=${encodeURIComponent(path)}`)
		container.replaceChildren(...data.entries.map((entry) => row(entry, depth)))
	}

	function row(entry, depth) {
		const isDir = entry.type === "dir"
		const chevron = el("span", { class: "chev" }, isDir ? icon("chevronRight") : null)
		let iconNode = fileIcon(entry.name, { dir: isDir, expanded: false })
		const line = el("div", { class: `tree-row ${entry.hidden ? "dim" : ""}`, role: "treeitem" }, chevron, iconNode, el("span", { class: "name" }, entry.name))
		line.style.setProperty("--depth", String(depth))
		rowsByPath.set(entry.path, line)
		const children = el("div", { class: "tree-children" })
		const node = el("div", { class: "tree-node" }, line, children)
		if (isDir) line.setAttribute("aria-expanded", "false")

		line.addEventListener("click", async () => {
			if (!isDir) {
				openFile(entry.path)
				return
			}
			if (children.dataset.loaded) {
				children.hidden = !children.hidden
				line.setAttribute("aria-expanded", String(!children.hidden))
				iconNode.replaceWith((iconNode = fileIcon(entry.name, { dir: true, expanded: !children.hidden })))
				return
			}
			children.dataset.loaded = "1"
			line.setAttribute("aria-expanded", "true")
			iconNode.replaceWith((iconNode = fileIcon(entry.name, { dir: true, expanded: true })))
			try {
				await listInto(entry.path, children, depth + 1)
			} catch (error) {
				toast(error.message, "error")
			}
		})
		return node
	}

	function markActive(path) {
		for (const [key, line] of rowsByPath) line.classList.toggle("active", key === path)
	}

	async function setRoot(path) {
		if (!path || path === rootPath) return
		rootPath = path
		rootNameEl.textContent = basename(path) || path
		treeEl.replaceChildren()
		rowsByPath.clear()
		try {
			await listInto(path, treeEl, 0)
			if (rootPath !== path) return
			markActive(app.state.activeFile)
		} catch (error) {
			if (rootPath === path) treeEl.append(el("div", { class: "tree-error" }, error.message))
		}
	}

	async function refreshTree() {
		if (!rootPath) return
		const target = rootPath
		rootPath = null
		await setRoot(target)
	}

	// ---------- editor ----------
	async function openFile(path) {
		app.togglePane?.("editor", true)
		const same = (a, b) => a === b || a.split(String.fromCharCode(92)).join("/") === b.split(String.fromCharCode(92)).join("/")
		const existing = app.state.openFiles.find((file) => same(file.path, path))
		if (existing) {
			app.state.activeFile = existing.path
			renderEditor()
			return
		}
		try {
			const file = await api.get(`/api/fs/read?path=${encodeURIComponent(path)}`)
			app.state.openFiles.push(file)
			// The server resolves the path, so use its form as the active file.
			app.state.activeFile = file.path
			renderEditor()
		} catch (error) {
			toast(error.message, "error")
		}
	}

	/** Re-read a file the agent changed so the preview never shows a stale copy. */
	async function refreshFile(path) {
		const open = app.state.openFiles.find((file) => file.path === path || file.path.endsWith(path) || path.endsWith(file.path))
		if (!open) return
		try {
			Object.assign(open, await api.get(`/api/fs/read?path=${encodeURIComponent(open.path)}`))
			if (app.state.activeFile === open.path) renderEditor()
			else renderTabs()
		} catch (error) {
			toast(error.message, "error")
		}
	}

	function tabMenu(file, event) {
		event.preventDefault()
		const root = app.state.sessions.find((entry) => entry.sessionId === app.state.activeSessionId)?.projectPath ?? ""
		const relative = root && file.path.startsWith(root) ? file.path.slice(root.length + 1) : file.path
		showContextMenu(event.clientX, event.clientY, [
			{ label: "Close", action: () => closeFile(file.path) },
			{ label: "Close all", action: () => closeAllFiles() },
			{
				label: "Close others",
				action: () => {
					app.state.openFiles = app.state.openFiles.filter((entry) => entry.path === file.path)
					app.state.activeFile = file.path
					renderEditor()
				},
			},
			"sep",
			{ label: "Copy path", action: () => navigator.clipboard?.writeText(file.path) },
			{ label: "Copy relative path", action: () => navigator.clipboard?.writeText(relative) },
			{
				label: "Reveal in file explorer",
				action: () => api.post("/api/fs/reveal", { path: file.path }).catch((error) => toast(error.message, "error")),
			},
		])
	}

	function closeAllFiles() {
		app.state.openFiles = []
		app.state.activeFile = null
		renderEditor()
	}

	function closeFile(path) {
		app.state.openFiles = app.state.openFiles.filter((file) => file.path !== path)
		if (app.state.activeFile === path) app.state.activeFile = app.state.openFiles.at(-1)?.path ?? null
		renderEditor()
	}

	function renderTabs() {
		tabsEl.replaceChildren()
		for (const file of app.state.openFiles) {
			const close = el(
				"span",
				{
					class: "close",
					title: "Close",
					onclick: (event) => {
						event.stopPropagation()
						closeFile(file.path)
					},
				},
				icon("close"),
			)
			tabsEl.append(
				el(
					"div",
					{
						class: `tab ${file.path === app.state.activeFile ? "active" : ""}`,
						title: file.path,
						oncontextmenu: (event) => tabMenu(file, event),
						onclick: () => {
							app.state.activeFile = file.path
							renderEditor()
						},
					},
					fileIcon(file.name, { className: "tab-icon" }),
					el("span", { class: "tab-name" }, file.name),
					close,
				),
			)
		}
	}

	function renderEditor() {
		renderTabs()
		markActive(app.state.activeFile)
		const file = app.state.openFiles.find((entry) => entry.path === app.state.activeFile)
		const isMarkdown = file?.language === "markdown"
		toolbar.hidden = !isMarkdown
		editorBody.replaceChildren()

		if (!file) {
			editorBody.append(el("div", { class: "empty" }, "Select a file in the workspace tree to preview it."))
			return
		}
		if (file.binary) {
			if (/\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i.test(file.name)) {
				editorBody.append(
					el(
						"div",
						{ class: "image-preview" },
						el("img", { src: `/api/fs/raw?path=${encodeURIComponent(file.path)}`, alt: file.name }),
					),
				)
				return
			}
			editorBody.append(el("div", { class: "empty" }, "Binary file — not shown."))
			return
		}
		if (isMarkdown) {
			let pathLabel = toolbar.querySelector(".path")
			if (!pathLabel) {
				pathLabel = el("span", { class: "path" })
				toolbar.prepend(pathLabel)
			}
			pathLabel.textContent = file.path
			for (const button of mdMode.querySelectorAll(".seg-btn")) {
				button.classList.toggle("active", button.dataset.mode === mdView)
			}
			if (mdView === "preview") {
				editorBody.append(el("div", { class: "md-preview md", html: renderMarkdown(file.content) }))
				return
			}
		}
		if (file.truncated) {
			editorBody.append(el("div", { class: "editor-note" }, "Showing the first 1 MB of this file."))
		}
		const lineCount = file.content.split("\n").length
		const gutter = el("div", { class: "gutter" }, Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"))
		const code = el("code", { class: `language-${file.language}`, html: highlight(file.content, file.language) })
		editorBody.append(el("div", { class: "code-scroll" }, gutter, el("pre", {}, code)))
	}

	function getSelection() {
		const selection = window.getSelection?.()
		if (!selection || selection.isCollapsed) return null
		const text = selection.toString()
		if (!text.trim() || !editorBody.contains(selection.anchorNode)) return null
		return text
	}

	mdMode.addEventListener("click", (event) => {
		const button = event.target.closest(".seg-btn")
		if (!button) return
		mdView = button.dataset.mode === "preview" ? "preview" : "code"
		localStorage.setItem("dirac.mdView", mdView)
		renderEditor()
	})

	// ---------- extensions window ----------
	function switchControl(kind, item) {
		const input = el("input", { type: "checkbox" })
		input.checked = item.enabled !== false
		input.disabled = item.toggleable === false
		input.addEventListener("change", async () => {
			try {
				extData = await api.post("/api/extensions/toggle", { kind, id: item.id, enabled: input.checked })
				toast("Saved. Applies to new and restarted sessions.")
				renderExtensions()
			} catch (error) {
				toast(error.message, "error")
				input.checked = !input.checked
			}
		})
		return el("label", { class: "switch" }, input, el("span"))
	}

	function previewText(kind, item) {
		if (kind === "skill") return item.preview || item.description || "No description."
		if (kind === "tool") return item.description || "No description."
		return item.toggleable === false
			? "Project rule: read-only from the frontend."
			: "Global rule in the frontend's own Rules folder."
	}

	/** Rendered markdown of a rule document, fetched once per path. */
	async function ruleMarkdown(item) {
		if (!item?.path) return null
		if (ruleCache.has(item.path)) return ruleCache.get(item.path)
		let html = null
		try {
			const file = await api.get(`/api/fs/read?path=${encodeURIComponent(item.path)}`)
			html = renderMarkdown(file.content ?? "")
		} catch {
			html = null
		}
		ruleCache.set(item.path, html)
		return html
	}

	function showPreview(kind, item) {
		for (const row of extList.querySelectorAll(".ext-card")) row.classList.toggle("active", row.dataset.id === item.id)
		const body = el("div", { class: "pv-body" }, previewText(kind, item))
		const nodes = [
			el("div", { class: "pv-title" }, kind === "rule" ? `${item.name}.md` : item.name),
			el("div", { class: "pv-sub" }, item.path ?? item.origin ?? ""),
			body,
		]
		if (item.modifiedAt) nodes.push(el("div", { class: "pv-sub" }, `Edited ${formatDateTime(item.modifiedAt)}`))
		extPreview.replaceChildren(...nodes)
		if (kind !== "rule") return
		const token = ++previewToken
		ruleMarkdown(item).then((html) => {
			if (!html || token !== previewToken) return
			body.replaceChildren(el("div", { class: "md pv-md", html }))
		})
	}

	function extRow(kind, item) {
		const enabled = item.enabled !== false
		const card = el(
			"div",
			{ class: `ext-card ${enabled ? "on" : "off"}`, tabindex: "0", dataset: { id: item.id, kind } },
			el(
				"div",
				{ class: "ext-card-top" },
				el("span", { class: "ext-card-icon" }, icon(kind === "skill" ? "star" : kind === "tool" ? "bolt" : "rule")),
				el(
					"div",
					{},
					el("div", { class: "ext-card-name" }, kind === "rule" ? `${item.name}.md` : item.name),
					el("div", { class: "ext-card-origin" }, item.origin ?? item.source ?? ""),
				),
			),
			el("div", { class: "ext-card-desc" }, previewText(kind, item)),
			el(
				"div",
				{ class: "ext-card-foot" },
				el("span", { class: "ext-card-state" }, item.toggleable === false ? "Read-only" : enabled ? "Enabled" : "Disabled"),
				switchControl(kind, item),
			),
		)
		card.addEventListener("mouseenter", () => showPreview(kind, item))
		card.addEventListener("focus", () => showPreview(kind, item))
		return card
	}

	function section(title, iconName, rows) {
		if (!rows.length) return null
		return el(
			"div",
			{ class: "ext-section", dataset: { kind: title.toLowerCase().replace(/s$/, "") } },
			el("div", { class: "ext-section-head" }, icon(iconName), el("span", {}, title), el("span", { class: "count" }, String(rows.length))),
			el("div", { class: "ext-grid" }, ...rows),
		)
	}

	function renderExtensions() {
		if (!extData) return
		const query = extQuery.trim().toLowerCase()
		const match = (item) => !query || `${item.name} ${item.origin ?? ""} ${item.preview ?? ""} ${item.description ?? ""}`.toLowerCase().includes(query)
		const sections = []
		if (extFilter === "all" || extFilter === "skills") {
			sections.push(section("Skills", "star", extData.skills.filter(match).map((item) => extRow("skill", item))))
		}
		if (extFilter === "all" || extFilter === "tools") {
			sections.push(section("Tools", "bolt", extData.tools.filter(match).map((item) => extRow("tool", item))))
		}
		if (extFilter === "all" || extFilter === "rules") {
			sections.push(section("Rules", "rule", extData.rules.filter(match).map((item) => extRow("rule", item))))
		}
		const visible = sections.filter(Boolean)
		extList.replaceChildren(...(visible.length ? visible : [el("div", { class: "ext-section-head" }, "Nothing matches this filter.")]))
		extFooter.replaceChildren(
			el("span", {}, `Skills ${extData.skills.length}`),
			el("span", {}, `Tools ${extData.tools.length}`),
			el("span", {}, `Rules ${extData.rules.length}`),
			el("span", { class: "spacer" }),
			el("span", {}, "Toggles apply to new and restarted sessions."),
		)
	}

	async function loadExtensions() {
		ruleCache.clear()
		try {
			extData = await api.get("/api/extensions")
		} catch (error) {
			toast(error.message, "error")
			extData = null
		}
		renderExtensions()
	}

	async function openExtensions() {
		extWindow.hidden = false
		extPreview.replaceChildren(el("div", { class: "pv-empty" }, "Hover a skill, tool or rule to preview it."))
		$("#open-extensions")?.classList.add("active")
		await loadExtensions()
		extSearch.focus()
	}

	function closeExtensions() {
		extWindow.hidden = true
		$("#open-extensions")?.classList.remove("active")
	}

	extFilters.addEventListener("click", (event) => {
		const chip = event.target.closest(".chip")
		if (!chip) return
		extFilter = chip.dataset.filter ?? "all"
		for (const other of extFilters.querySelectorAll(".chip")) other.classList.toggle("active", other === chip)
		renderExtensions()
	})
	extSearch.addEventListener("input", () => {
		extQuery = extSearch.value
		renderExtensions()
	})
	extClose.addEventListener("click", closeExtensions)
	extWindow.addEventListener("click", (event) => {
		if (event.target === extWindow) closeExtensions()
	})
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !extWindow.hidden) closeExtensions()
	})

	refreshBtn.addEventListener("click", refreshTree)
	renderEditor()

	app.panels = {
		closeAllFiles,
		closeExtensions,
		refreshFile,
		getSelection,
		loadExtensions,
		openExtensions,
		openFile,
		renderEditor,
		setRoot,
	}
}
