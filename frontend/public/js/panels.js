// Right-hand panes: workspace file tree, code preview with tabs, and the extensions panel.

import { api } from "./api.js"
import { $, basename, el, formatDateTime, highlight, toast } from "./util.js"

export function initPanels(app) {
	const treeEl = $("#tree")
	const rootNameEl = $("#tree-root-name")
	const refreshBtn = $("#tree-refresh")
	const tabsEl = $("#tabs")
	const editorBody = $("#editor-body")
	const extensionsEl = $("#extensions")
	const extensionsBtn = $("#open-extensions")

	let rootPath = null

	// ---------- file tree ----------
	async function listInto(path, container, depth) {
		const data = await api.get(`/api/fs/list?path=${encodeURIComponent(path)}`)
		container.innerHTML = ""
		for (const entry of data.entries) container.append(row(entry, depth))
	}

	function row(entry, depth) {
		const chevron = el("span", { class: "chev" }, entry.type === "dir" ? "▸" : "")
		const line = el(
			"div",
			{ class: `tree-row ${entry.hidden ? "dim" : ""}`, style: `padding-left:${6 + depth * 12}px` },
			chevron,
			el("span", { class: `glyph ${entry.type}` }),
			el("span", { class: "name" }, entry.name),
		)
		const children = el("div", { class: "tree-children" })
		line.addEventListener("click", async () => {
			if (entry.type === "dir") {
				if (children.dataset.loaded) {
					children.hidden = !children.hidden
					chevron.textContent = children.hidden ? "▸" : "▾"
					return
				}
				children.dataset.loaded = "1"
				chevron.textContent = "▾"
				try {
					await listInto(entry.path, children, depth + 1)
				} catch (error) {
					toast(error.message, "error")
				}
				return
			}
			openFile(entry.path)
		})
		return el("div", {}, line, children)
	}

	async function setRoot(path) {
		if (!path || path === rootPath) return
		rootPath = path
		rootNameEl.textContent = basename(path) || path
		treeEl.innerHTML = ""
		try {
			await listInto(path, treeEl, 0)
		} catch (error) {
			treeEl.append(el("div", { class: "session-empty" }, error.message))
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
		const existing = app.state.openFiles.find((file) => file.path === path)
		if (existing) {
			app.state.activeFile = path
			renderEditor()
			return
		}
		try {
			const file = await api.get(`/api/fs/read?path=${encodeURIComponent(path)}`)
			app.state.openFiles.push(file)
			app.state.activeFile = path
			if (!app.state.panes.editor) app.togglePane("editor", true)
			renderEditor()
		} catch (error) {
			toast(error.message, "error")
		}
	}

	function closeFile(path) {
		app.state.openFiles = app.state.openFiles.filter((file) => file.path !== path)
		if (app.state.activeFile === path) app.state.activeFile = app.state.openFiles.at(-1)?.path ?? null
		renderEditor()
	}

	function renderEditor() {
		tabsEl.innerHTML = ""
		for (const file of app.state.openFiles) {
			tabsEl.append(
				el(
					"div",
					{
						class: `tab ${file.path === app.state.activeFile ? "active" : ""}`,
						title: file.path,
						onclick: () => {
							app.state.activeFile = file.path
							renderEditor()
						},
					},
					el("span", {}, file.name),
					el(
						"span",
						{
							class: "close",
							title: "Close",
							onclick: (event) => {
								event.stopPropagation()
								closeFile(file.path)
							},
						},
						"×",
					),
				),
			)
		}

		editorBody.innerHTML = ""
		const file = app.state.openFiles.find((entry) => entry.path === app.state.activeFile)
		if (!file) {
			editorBody.append(el("div", { class: "empty" }, "Select a file in the workspace tree to preview it."))
			return
		}
		if (file.binary) {
			editorBody.append(el("div", { class: "empty" }, "Binary file — not shown."))
			return
		}
		if (file.truncated) {
			editorBody.append(el("div", { class: "editor-note" }, "Showing the first 1 MB of this file."))
		}
		const lineCount = file.content.split("\n").length
		const gutter = el(
			"div",
			{ class: "gutter" },
			Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
		)
		const code = el("code", { class: `language-${file.language}`, html: highlight(file.content, file.language) })
		editorBody.append(el("div", { class: "code-scroll" }, gutter, el("pre", {}, code)))
	}

	// ---------- extensions ----------
	function switchControl(kind, item) {
		const input = el("input", {
			type: "checkbox",
			checked: item.enabled ? "" : null,
			disabled: item.toggleable === false ? "" : null,
			onchange: async () => {
				try {
					await api.post("/api/extensions/toggle", { kind, id: item.id, enabled: input.checked })
					toast("Saved. Applies to new and restarted sessions.")
					await renderExtensions()
				} catch (error) {
					toast(error.message, "error")
					input.checked = !input.checked
				}
			},
		})
		if (item.enabled) input.checked = true
		return el("label", { class: "switch" }, input, el("span"))
	}

	function section(title, rows) {
		return el("div", { class: "ext-section" }, el("h4", {}, `${title} (${rows.length})`), ...rows)
	}

	async function renderExtensions() {
		let data
		try {
			data = await api.get("/api/extensions")
		} catch (error) {
			toast(error.message, "error")
			return
		}
		const body = el("div", { class: "ext-body" })
		body.append(
			section(
				"Skills",
				data.skills.map((skill) =>
					el(
						"div",
						{ class: "ext-row", title: skill.description || skill.path },
						el("span", { class: "name" }, skill.name),
						el("span", { class: "kind" }, skill.source),
						switchControl("skill", skill),
					),
				),
			),
			section(
				"Tools",
				data.tools.map((tool) =>
					el(
						"div",
						{ class: "ext-row", title: tool.path },
						el("span", { class: "name" }, tool.name),
						el("span", { class: "kind" }, tool.kind === "mcp" ? "mcp" : "custom"),
						switchControl("tool", tool),
					),
				),
			),
			section(
				"Rules",
				data.rules.map((rule) =>
					el(
						"div",
						{ class: "ext-row", title: rule.path },
						el("span", { class: "name" }, `${rule.name}.md`),
						el("span", { class: "sub" }, `added ${formatDateTime(rule.createdAt)} · edited ${formatDateTime(rule.modifiedAt)}`),
					),
				),
			),
		)
		extensionsEl.innerHTML = ""
		extensionsEl.append(
			el(
				"div",
				{ class: "ext-head" },
				el("span", {}, "Extensions"),
				el("button", { class: "icon-btn small", title: "Close", onclick: toggleExtensions }, "×"),
			),
			body,
		)
	}

	function toggleExtensions() {
		extensionsEl.hidden = !extensionsEl.hidden
		extensionsBtn.classList.toggle("active", !extensionsEl.hidden)
		if (!extensionsEl.hidden) renderExtensions()
	}

	refreshBtn.addEventListener("click", refreshTree)
	renderEditor()

	app.panels = { openFile, renderEditor, setRoot, toggleExtensions }
}
