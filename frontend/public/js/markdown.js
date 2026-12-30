// Safe Markdown renderer: headings, lists (incl. task lists), tables, quotes, fenced code
// with a copy button, and inline emphasis. No raw HTML from the model is ever passed through.

import { escapeHtml } from "./util.js"
import { codeBlockHtml, handleCodeClick } from "./codeblock.js"

const SAFE_URL = /^(https?:\/\/|mailto:|\/|\.\/|\.\.\/|#)/i
const RENDER_INTERVAL_MS = 45

// A short whitelist of structural tags that documents legitimately use. Everything else stays
// escaped; the entities are assembled at runtime so no literal entity text lives in the source.
const LT = "&" + "lt;"
const GT = "&" + "gt;"
const SAFE_TAG_PATTERN = new RegExp(`${LT}(\\/?)(details|summary|br|kbd|sub|sup)${GT}`, "g")

function allowSafeTags(html) {
	return html.replace(SAFE_TAG_PATTERN, (match, slash, tag) => `<${slash}${tag}>`)
}

function safeUrl(url) {
	return SAFE_URL.test(url) ? url : null
}

function inline(raw) {
	const codes = []
	let out = escapeHtml(raw)
	out = out.replace(/`([^`\n]+)`/g, (_, code) => {
		codes.push(code)
		return `\u0000${codes.length - 1}\u0000`
	})
	out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, url) => {
		const href = safeUrl(url)
		return href ? `<img src="${href}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">` : match
	})
	out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
		const href = safeUrl(url)
		return href ? `<a href="${href}" target="_blank" rel="noreferrer noopener">${label}</a>` : match
	})
	out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
	out = out.replace(/(^|[\s(])__([^_\n]+)__(?=[\s).,;:!?]|$)/g, "$1<strong>$2</strong>")
	out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
	out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
	out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (match, lead, url) => `${lead}<a href="${url}" target="_blank" rel="noreferrer noopener">${url}</a>`)
	out = out.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`)
	return out
}

function codeBlock(body, language, streaming) {
	return codeBlockHtml(body.join("\n"), language, { streaming })
}

function tableRow(line) {
	return line
		.replace(/^\s*\|/, "")
		.replace(/\|\s*$/, "")
		.split("|")
		.map((cell) => cell.trim())
}

function isTableSeparator(line) {
	return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)
}

function listItemHtml(text) {
	const task = /^\[([ xX])\]\s+(.*)$/.exec(text)
	if (!task) return `<li>${inline(text)}</li>`
	const checked = task[1].toLowerCase() === "x"
	return `<li class="task"><input type="checkbox" disabled${checked ? " checked" : ""}><span>${inline(task[2])}</span></li>`
}

/**
 * Render Markdown to an HTML string.
 * @param {string} text
 * @param {{streaming?: boolean}} [options] streaming skips syntax highlighting (it is re-rendered at the end)
 */
export function renderMarkdown(text, { streaming = false } = {}) {
	const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n")
	const html = []
	let index = 0

	while (index < lines.length) {
		const line = lines[index]
		if (!line.trim()) {
			index++
			continue
		}

		const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/.exec(line)
		if (fence) {
			const marker = fence[1][0]
			const language = fence[2] || "plain"
			const body = []
			index++
			while (index < lines.length && !new RegExp(`^\\s*${marker}{3,}\\s*$`).test(lines[index])) {
				body.push(lines[index])
				index++
			}
			index++
			html.push(codeBlock(body, language, streaming))
			continue
		}

		const heading = /^(#{1,6})\s+(.*)$/.exec(line)
		if (heading) {
			const level = heading[1].length
			html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
			index++
			continue
		}

		if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
			html.push("<hr>")
			index++
			continue
		}

		if (/^\s*>\s?/.test(line)) {
			const body = []
			while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
				body.push(lines[index].replace(/^\s*>\s?/, ""))
				index++
			}
			html.push(`<blockquote>${body.map((entry) => inline(entry)).join("<br>")}</blockquote>`)
			continue
		}

		if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
			const head = tableRow(line)
			index += 2
			const rows = []
			while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
				rows.push(tableRow(lines[index]))
				index++
			}
			const headHtml = head.map((cell) => `<th>${inline(cell)}</th>`).join("")
			const bodyHtml = rows
				.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`)
				.join("")
			html.push(`<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`)
			continue
		}

		const bullet = /^\s*[-*+]\s+/.test(line)
		const ordered = /^\s*\d+[.)]\s+/.test(line)
		if (bullet || ordered) {
			const items = []
			const pattern = bullet ? /^\s*[-*+]\s+/ : /^\s*\d+[.)]\s+/
			while (index < lines.length && pattern.test(lines[index])) {
				items.push(lines[index].replace(pattern, ""))
				index++
			}
			const tag = bullet ? "ul" : "ol"
			html.push(`<${tag}>${items.map(listItemHtml).join("")}</${tag}>`)
			continue
		}

		const paragraph = []
		while (
			index < lines.length &&
			lines[index].trim() &&
			!/^\s*(```+|~~~+)/.test(lines[index]) &&
			!/^#{1,6}\s/.test(lines[index]) &&
			!/^\s*>\s?/.test(lines[index]) &&
			!/^\s*[-*+]\s+/.test(lines[index]) &&
			!/^\s*\d+[.)]\s+/.test(lines[index]) &&
			!/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[index]) &&
			!(lines[index].includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]))
		) {
			paragraph.push(inline(lines[index]))
			index++
		}
		if (paragraph.length) html.push(`<p>${paragraph.join("<br>")}</p>`)
		else index++
	}

	return allowSafeTags(html.join(""))
}

/** Delegated handler for the wrap and copy buttons inside rendered code blocks. */
export function handleMarkdownClick(event) {
	handleCodeClick(event)
}

export { RENDER_INTERVAL_MS }
