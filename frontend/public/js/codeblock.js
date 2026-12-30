// One code block component for the whole transcript: a head bar with the language on the
// left and wrap + copy on the right, and Prism highlighting whenever a language is known.
// markdown.js uses the HTML form and tools.js the DOM form, so replies and tool results match.

import { el, escapeHtml, highlight } from "./util.js"

const WRAP_KEY = "dirac.codeWrap"

/** Aliases for the Prism components loaded in index.html. */
const ALIASES = {
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	htm: "markup",
	html: "markup",
	xml: "markup",
	svg: "markup",
	sh: "bash",
	zsh: "bash",
	shell: "bash",
	ps1: "powershell",
	pwsh: "powershell",
	yml: "yaml",
	md: "markdown",
	py: "python",
	rb: "ruby",
	rs: "rust",
	cs: "csharp",
	kt: "kotlin",
	jsonc: "json",
	patch: "diff",
	toml: "ini",
	text: "plain",
	txt: "plain",
}

const EXTENSIONS = {
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	jsx: "jsx",
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "tsx",
	json: "json",
	json5: "json5",
	jsonc: "json",
	css: "css",
	scss: "scss",
	less: "less",
	html: "markup",
	htm: "markup",
	xml: "markup",
	svg: "markup",
	md: "markdown",
	markdown: "markdown",
	py: "python",
	rb: "ruby",
	rs: "rust",
	go: "go",
	java: "java",
	c: "c",
	h: "c",
	cpp: "cpp",
	cc: "cpp",
	hpp: "cpp",
	cs: "csharp",
	php: "php",
	lua: "lua",
	swift: "swift",
	kt: "kotlin",
	sql: "sql",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	ps1: "powershell",
	yml: "yaml",
	yaml: "yaml",
	toml: "ini",
	ini: "ini",
	graphql: "graphql",
	gql: "graphql",
	diff: "diff",
	patch: "diff",
}

/** Map a fence label or an extension to a Prism language name; unknown names stay as they are. */
export function normaliseLanguage(language) {
	const key = String(language ?? "").trim().toLowerCase()
	if (!key) return "plain"
	return ALIASES[key] ?? key
}

/** Language for a file path, mirroring the server's own mapping. */
export function languageForPath(filePath) {
	const base = String(filePath ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? ""
	if (base === "dockerfile") return "docker"
	if (base === "makefile") return "makefile"
	if (base.startsWith(".env")) return "ini"
	const dot = base.lastIndexOf(".")
	return EXTENSIONS[dot === -1 ? "" : base.slice(dot + 1)] ?? "plain"
}

function parsesAsJson(value) {
	try {
		JSON.parse(value)
		return true
	} catch {
		return false
	}
}

/** Language for text with no hint: JSON when it parses, unified diffs, otherwise plain text. */
export function detectLanguage(text) {
	const value = String(text ?? "").trim()
	if (!value) return "plain"
	if ((value.startsWith("{") || value.startsWith("[")) && parsesAsJson(value)) return "json"
	if (/^diff --git /m.test(value) || /^@@ -\d/m.test(value)) return "diff"
	return "plain"
}

function wrapPreference() {
	try {
		return localStorage.getItem(WRAP_KEY) === "1"
	} catch {
		return false
	}
}

function label(language) {
	return language === "plain" ? "text" : language
}

function wrapLabel(wrap) {
	return wrap ? "Unwrap" : "Wrap"
}

/** The wrap and copy buttons; blocks that keep their own head (diffs) use this on its own. */
export function codeActionsNode({ wrap = wrapPreference() } = {}) {
	return el(
		"span",
		{ class: "code-actions" },
		el(
			"button",
			{ type: "button", class: "code-btn wrap-btn", title: "Wrap content", "aria-pressed": wrap ? "true" : "false" },
			wrapLabel(wrap),
		),
		el("button", { type: "button", class: "code-btn copy-btn", title: "Copy" }, "Copy"),
	)
}

function headHtml(language, wrap) {
	const pressed = wrap ? "true" : "false"
	return `<div class="code-head"><span class="code-lang">${escapeHtml(label(language))}</span><span class="code-actions"><button type="button" class="code-btn wrap-btn" title="Wrap content" aria-pressed="${pressed}">${wrapLabel(wrap)}</button><button type="button" class="code-btn copy-btn" title="Copy">Copy</button></span></div>`
}

/** HTML form for rendered Markdown. Streaming blocks stay unhighlighted until they settle. */
export function codeBlockHtml(text, language, { streaming = false } = {}) {
	const value = String(text ?? "")
	const lang = normaliseLanguage(language)
	const inner = streaming ? escapeHtml(value) : highlight(value, lang)
	const wrap = wrapPreference()
	const classes = ["code-block", wrap ? "wrap" : ""].filter(Boolean).join(" ")
	return `<div class="${classes}" data-lang="${escapeHtml(lang)}">${headHtml(lang, wrap)}<pre class="code-pre"><code class="language-${escapeHtml(lang)}">${inner}</code></pre></div>`
}

/** DOM form for tool cards. */
export function codeBlockNode(text, language, { extraClass = "" } = {}) {
	const value = String(text ?? "")
	const lang = normaliseLanguage(language)
	const wrap = wrapPreference()
	const classes = ["code-block", extraClass, wrap ? "wrap" : ""].filter(Boolean).join(" ")
	return el(
		"div",
		{ class: classes, dataset: { lang } },
		el("div", { class: "code-head" }, el("span", { class: "code-lang" }, label(lang)), codeActionsNode({ wrap })),
		el("pre", { class: "code-pre" }, el("code", { class: `language-${lang}`, html: highlight(value, lang) })),
	)
}

function copyText(block) {
	const codes = [...block.querySelectorAll("code")]
	if (codes.length) return codes.map((code) => code.textContent ?? "").join("\n")
	const rows = [...block.querySelectorAll(".diff-row")]
	if (rows.length) {
		return rows.map((row) => `${row.querySelector(".mk")?.textContent ?? ""}${row.querySelector(".tx")?.textContent ?? ""}`).join("\n")
	}
	return block.textContent ?? ""
}

/** Delegated handler for the wrap and copy buttons of every code block. */
export function handleCodeClick(event) {
	const wrapButton = event.target.closest?.(".wrap-btn")
	if (wrapButton) {
		const block = wrapButton.closest(".code-block")
		if (!block) return
		const on = !block.classList.contains("wrap")
		block.classList.toggle("wrap", on)
		wrapButton.setAttribute("aria-pressed", on ? "true" : "false")
		wrapButton.textContent = wrapLabel(on)
		try {
			localStorage.setItem(WRAP_KEY, on ? "1" : "0")
		} catch {
			// storage is optional
		}
		return
	}

	const copyButton = event.target.closest?.(".copy-btn")
	if (!copyButton) return
	const block = copyButton.closest(".code-block")
	if (!block) return
	const settle = (text) => {
		copyButton.textContent = text
		setTimeout(() => {
			copyButton.textContent = "Copy"
		}, 1200)
	}
	navigator.clipboard?.writeText(copyText(block)).then(
		() => settle("Copied"),
		() => settle("Failed"),
	)
}
