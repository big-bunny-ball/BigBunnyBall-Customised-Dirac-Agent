// Small DOM + formatting helpers shared by the UI modules.

export const $ = (selector, root = document) => root.querySelector(selector)

export function el(tag, attributes = {}, ...children) {
	const node = document.createElement(tag)
	for (const [key, value] of Object.entries(attributes ?? {})) {
		if (value === null || value === undefined || value === false) continue
		if (key === "class") node.className = value
		else if (key === "dataset") Object.assign(node.dataset, value)
		else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value)
		else if (key === "html") node.innerHTML = value
		else if (value === true) node.setAttribute(key, "")
		else node.setAttribute(key, String(value))
	}
	for (const child of children.flat()) {
		if (child === null || child === undefined || child === false) continue
		node.append(child instanceof Node ? child : document.createTextNode(String(child)))
	}
	return node
}

// Entities are assembled at runtime so no literal entity text lives in the source.
const HTML_ESCAPES = {
	"&": "&" + "amp;",
	"<": "&" + "lt;",
	">": "&" + "gt;",
	'"': "&" + "quot;",
	"'": "&" + "#39;",
}

export function escapeHtml(text) {
	return String(text ?? "").replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character)
}

function inlineMarkdown(raw) {
	const codes = []
	let out = escapeHtml(raw)
	out = out.replace(/`([^`\n]+)`/g, (_, code) => {
		codes.push(code)
		return `\u0000${codes.length - 1}\u0000`
	})
	out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
	out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
	out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
	out = out.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`)
	return out
}

export function highlight(code, language) {
	const prism = globalThis.Prism
	if (prism && language && language !== "plain" && prism.languages[language]) {
		try {
			return prism.highlight(code, prism.languages[language], language)
		} catch {
			// fall through to escaped plain text
		}
	}
	return escapeHtml(code)
}

/** Minimal, safe Markdown renderer (headings, lists, quotes, fenced code, inline emphasis). */
export function renderMarkdown(text) {
	const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n")
	const html = []
	let index = 0
	while (index < lines.length) {
		const line = lines[index]
		if (!line.trim()) {
			index++
			continue
		}
		const fence = /^```([\w+-]*)\s*$/.exec(line)
		if (fence) {
			const language = fence[1] || "plain"
			const body = []
			index++
			while (index < lines.length && !/^```\s*$/.test(lines[index])) {
				body.push(lines[index])
				index++
			}
			index++
			html.push(`<pre><code class="language-${escapeHtml(language)}">${highlight(body.join("\n"), language)}</code></pre>`)
			continue
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(line)
		if (heading) {
			const level = Math.min(heading[1].length + 1, 6)
			html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`)
			index++
			continue
		}
		if (/^>\s?/.test(line)) {
			const body = []
			while (index < lines.length && /^>\s?/.test(lines[index])) {
				body.push(lines[index].replace(/^>\s?/, ""))
				index++
			}
			html.push(`<blockquote>${body.map((l) => inlineMarkdown(l)).join("<br>")}</blockquote>`)
			continue
		}
		if (/^\s*[-*+]\s+/.test(line)) {
			const items = []
			while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
				items.push(`<li>${inlineMarkdown(lines[index].replace(/^\s*[-*+]\s+/, ""))}</li>`)
				index++
			}
			html.push(`<ul>${items.join("")}</ul>`)
			continue
		}
		if (/^\s*\d+[.)]\s+/.test(line)) {
			const items = []
			while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
				items.push(`<li>${inlineMarkdown(lines[index].replace(/^\s*\d+[.)]\s+/, ""))}</li>`)
				index++
			}
			html.push(`<ol>${items.join("")}</ol>`)
			continue
		}
		const paragraph = []
		while (index < lines.length && lines[index].trim() && !/^(```|#{1,6}\s|>\s?|\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[index])) {
			paragraph.push(inlineMarkdown(lines[index]))
			index++
		}
		html.push(`<p>${paragraph.join("<br>")}</p>`)
	}
	return html.join("")
}

export function formatRelative(timestamp) {
	if (!timestamp) return ""
	const delta = Date.now() - Number(timestamp)
	if (delta < 0) return "now"
	const minutes = Math.floor(delta / 60000)
	if (minutes < 1) return "now"
	if (minutes < 60) return `${minutes}m`
	const hours = Math.floor(minutes / 60)
	if (hours < 24) return `${hours}h`
	const days = Math.floor(hours / 24)
	if (days < 7) return `${days}d`
	return new Date(Number(timestamp)).toLocaleDateString()
}

export function formatDateTime(timestamp) {
	if (!timestamp) return ""
	return new Date(Number(timestamp)).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	})
}

export function formatTokens(value) {
	const number = Number(value ?? 0)
	if (!number) return "0"
	if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`
	if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`
	return String(number)
}

export function basename(path) {
	if (!path) return ""
	const parts = String(path).split(/[\\/]/).filter(Boolean)
	return parts.at(-1) ?? path
}

export function toast(message, kind = "info", ms = 3500) {
	const root = $("#toast-root")
	const node = el("div", { class: `toast ${kind}` }, message)
	root.append(node)
	setTimeout(() => node.remove(), ms)
}

/** Open a modal; returns { root, close }. */
export function openModal({ title, content, footer, onClose }) {
	const root = $("#modal-root")
	root.innerHTML = ""
	const modal = el("div", { class: "modal", role: "dialog", "aria-modal": "true" })
	const close = () => {
		root.hidden = true
		root.innerHTML = ""
		document.removeEventListener("keydown", onKey)
		onClose?.()
	}
	const onKey = (event) => {
		if (event.key === "Escape") close()
	}
	modal.append(
		el("header", {}, el("span", {}, title), el("button", { class: "icon-btn small", title: "Close", onclick: close }, "×")),
		el("div", { class: "content" }, content),
		footer ? el("footer", {}, footer) : null,
	)
	root.append(modal)
	root.hidden = false
	root.onclick = (event) => {
		if (event.target === root) close()
	}
	document.addEventListener("keydown", onKey)
	return { root, modal, close }
}

export function showContextMenu(x, y, items) {
	const menu = $("#context-menu")
	menu.innerHTML = ""
	for (const item of items) {
		if (item === "sep") {
			menu.append(el("div", { class: "sep" }))
			continue
		}
		menu.append(
			el(
				"button",
				{
					class: item.danger ? "danger" : "",
					onclick: () => {
						hideContextMenu()
						item.action()
					},
				},
				item.label,
			),
		)
	}
	menu.hidden = false
	const width = menu.offsetWidth
	const height = menu.offsetHeight
	menu.style.left = `${Math.min(x, window.innerWidth - width - 8)}px`
	menu.style.top = `${Math.min(y, window.innerHeight - height - 8)}px`
}

export function hideContextMenu() {
	const menu = $("#context-menu")
	if (menu) menu.hidden = true
}

document.addEventListener("click", (event) => {
	const menu = $("#context-menu")
	if (menu && !menu.hidden && !menu.contains(event.target)) hideContextMenu()
})
document.addEventListener("keydown", (event) => {
	if (event.key === "Escape") hideContextMenu()
})
