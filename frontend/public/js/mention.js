// Composer pickers: "@" inserts a workspace file reference, "/" names a command or a skill.
// The picker owns the keyboard while it is open; the composer only sends when it is closed.

import { api } from "./api.js"
import { el } from "./util.js"
import { fileIcon, icon, loadFileIcons } from "./icons.js"

const TOKEN = /(^|\s)([@/])([^\s@/]*)$/
const DEBOUNCE_MS = 140

export function initMention({ app, textarea, popover }) {
	if (!textarea || !popover) return { isOpen: () => false, close() {} }

	const headLabel = el("span", {}, "")
	const headCount = el("span", { class: "count" }, "")
	const list = el("div", { class: "mention-list" })
	popover.replaceChildren(el("div", { class: "mention-head" }, headLabel, headCount), list)
	popover.hidden = true

	let items = []
	let swallow = false
	let loading = false
	let active = 0
	let trigger = null
	let token = 0
	let timer = null
	let skillsPromise = null

	const session = () => app.state.sessions.find((entry) => entry.sessionId === app.state.activeSessionId) ?? null

	function close() {
		clearTimeout(timer)
		token++
		trigger = null
		items = []
		active = 0
		loading = false
		popover.hidden = true
	}

	function isOpen() {
		return !popover.hidden || swallow
	}

	function currentToken() {
		const caret = textarea.selectionStart ?? textarea.value.length
		const before = textarea.value.slice(0, caret)
		const match = before.match(TOKEN)
		if (!match) return null
		return { char: match[2], query: match[3], start: caret - match[3].length - 1 }
	}

	function accept(index) {
		const item = items[index]
		if (!item || !trigger) return
		const caret = textarea.selectionStart ?? textarea.value.length
		textarea.setRangeText(`${trigger.char}${item.value} `, trigger.start, caret, "end")
		textarea.focus()
		textarea.dispatchEvent(new Event("input", { bubbles: true }))
		close()
	}

	function render() {
		headLabel.textContent = trigger?.char === "@" ? "Files in this project" : "Commands and skills"
		headCount.textContent = items.length ? String(items.length) : ""
		list.replaceChildren(
			...(items.length
				? items.map((item, index) => {
						const node = el(
							"button",
							{ class: `mention-item ${index === active ? "active" : ""}`, type: "button", onmousedown: (event) => event.preventDefault(), onclick: () => accept(index) },
							el("span", { class: "mi-icon" }, item.iconNode ?? icon(item.icon)),
							el("span", { class: "mi-label" }, item.label),
							el("span", { class: "mi-sub" }, item.sub ?? ""),
						)
						return node
					})
				: [el("div", { class: "mention-empty" }, loading ? "Searching…" : "No matches.")]),
		)
		popover.hidden = false
		list.querySelector(".mention-item.active")?.scrollIntoView({ block: "nearest" })
	}

	async function fileItems(query) {
		const root = session()?.projectPath
		if (!root) return []
		await loadFileIcons()
		const data = await api.get(`/api/fs/search?root=${encodeURIComponent(root)}&q=${encodeURIComponent(query)}`)
		return (data.entries ?? []).map((entry) => ({
			value: entry.relative,
			label: entry.relative,
			sub: "file",
			iconNode: fileIcon(entry.name, { className: "tree-icon" }),
		}))
	}

	function clip(text, max) {
		const clean = String(text ?? "").replace(/\s+/g, " ").trim()
		if (clean.length <= max) return clean
		const cut = clean.slice(0, max)
		const space = cut.lastIndexOf(" ")
		return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
	}

	async function commandItems(query) {
		const needle = query.toLowerCase()
		skillsPromise ??= api
			.get("/api/extensions")
			.then((data) => data?.skills ?? [])
			.catch(() => [])
		const skills = await skillsPromise
		const commands = (app.state.commands ?? []).map((command) => ({
			value: command.name,
			label: `/${command.name}`,
			sub: command.description ?? "command",
			icon: "command",
		}))
		const skillItems = skills.map((skill) => ({
			value: skill.name ?? skill.id,
			label: `/${skill.name ?? skill.id}`,
			sub: skill.description ? clip(skill.description, 48) : "skill",
			icon: "star",
		}))
		// The agent lists its skills as slash commands too, so one name can arrive from both lists.
		const seen = new Set()
		const all = [...commands, ...skillItems].filter((item) => {
			if (seen.has(item.value)) return false
			seen.add(item.value)
			return true
		})
		if (!needle) return all.slice(0, 40)
		return all.filter((item) => item.label.toLowerCase().includes(needle) || item.sub.toLowerCase().includes(needle)).slice(0, 40)
	}

	function refresh() {
		const next = currentToken()
		if (!next || textarea.disabled) {
			if (isOpen()) close()
			return
		}
		trigger = next
		const mine = ++token
		clearTimeout(timer)
		loading = true
		if (!isOpen()) render()
		const run = async () => {
			try {
				const found = next.char === "@" ? await fileItems(next.query) : await commandItems(next.query)
				if (mine !== token) return
				items = found
				active = 0
				loading = false
				render()
			} catch {
				if (mine !== token) return
				items = []
				loading = false
				render()
			}
		}
		if (next.char === "/") run()
		else timer = setTimeout(run, DEBOUNCE_MS)
	}

	function swallowKey() {
		// The composer must not treat the key that accepted an item as "send".
		swallow = true
		setTimeout(() => {
			swallow = false
		}, 0)
	}

	textarea.addEventListener("input", refresh)
	textarea.addEventListener("click", refresh)
	textarea.addEventListener("blur", () => setTimeout(close, 120))
	textarea.addEventListener("keydown", (event) => {
		if (popover.hidden) return
		if (event.key === "ArrowDown") {
			event.preventDefault()
			swallowKey()
			active = items.length ? (active + 1) % items.length : 0
			render()
		} else if (event.key === "ArrowUp") {
			event.preventDefault()
			swallowKey()
			active = items.length ? (active - 1 + items.length) % items.length : 0
			render()
		} else if (event.key === "Enter" || event.key === "Tab") {
			if (!items.length) {
				// Nothing to accept: close so Enter reaches the composer and sends the text.
				close()
				return
			}
			event.preventDefault()
			event.stopPropagation()
			swallowKey()
			accept(active)
		} else if (event.key === "Escape") {
			swallowKey()
			event.preventDefault()
			close()
		}
	})

	return { isOpen, close, refresh }
}
