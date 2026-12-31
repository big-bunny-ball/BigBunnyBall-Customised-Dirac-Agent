// Tool call presentation: one descriptor per tool family, real diffs for edits, terminal
// blocks for commands, key/value rows for searches. Returns DOM, never HTML strings.

import { basename, el, highlight } from "./util.js"
import { diffLines, extractDiffSection, parseLooseDiff } from "./diff.js"
import { codeActionsNode, codeBlockNode, detectLanguage, languageForPath } from "./codeblock.js"

const MAX_TEXT = 20_000
const MAX_DIFF_ROWS = 400
const MAX_KV_VALUE = 120

function clip(text) {
	const value = String(text ?? "")
	if (value.length <= MAX_TEXT) return value
	return `${value.slice(0, MAX_TEXT)}\n… ${value.length - MAX_TEXT} more characters`
}

/** Anchored edits carry "id§content"; only the content is shown. */
function anchorText(anchor) {
	const value = String(anchor ?? "")
	const index = value.indexOf("§")
	return index === -1 ? value : value.slice(index + 1)
}

function pathsOf(input) {
	if (!input || typeof input !== "object") return []
	if (Array.isArray(input.paths)) return input.paths.map(String)
	if (typeof input.path === "string") return [input.path]
	if (Array.isArray(input.files) && typeof input.files[0]?.path === "string") return [input.files[0].path]
	return []
}

function pathOf(input) {
	return pathsOf(input)[0] ?? null
}

function commandsOf(input) {
	if (!input || typeof input !== "object") return []
	if (Array.isArray(input.commands)) {
		return input.commands.map((entry) => (typeof entry === "string" ? entry : (entry?.command ?? entry?.displayName ?? JSON.stringify(entry))))
	}
	if (typeof input.command === "string") return [input.command]
	if (typeof input.text === "string") return [input.text]
	return []
}

function contentText(item) {
	const parts = []
	for (const block of Array.isArray(item.content) ? item.content : []) {
		if (!block) continue
		if (block.type === "content") {
			const inner = block.content
			if (inner?.type === "text") parts.push(inner.text ?? "")
			else if (typeof inner === "string") parts.push(inner)
		} else if (block.type === "terminal") {
			parts.push(`[terminal ${block.terminalId}]`)
		}
	}
	return parts.join("\n\n").trim()
}

/** Live tool results arrive as objects; prefer their readable text over a JSON dump. */
function rawOutputText(raw) {
	if (typeof raw === "string") return raw
	if (raw && typeof raw === "object") {
		if (typeof raw.output === "string") return raw.output
		if (typeof raw.text === "string") return raw.text
		if (typeof raw.body === "string") return raw.body
	}
	return JSON.stringify(raw, null, 2)
}
export function outputText(item) {
	const parts = []
	const fromContent = contentText(item)
	if (fromContent) parts.push(fromContent)
	if (item.rawOutput !== undefined && item.rawOutput !== null) {
		const output = rawOutputText(item.rawOutput)
		if (output && output !== fromContent) parts.push(output)
	}
	return parts.join("\n\n").trim()
}

function diffBlocks(item) {
	return (Array.isArray(item.content) ? item.content : []).filter((block) => block?.type === "diff")
}

/** The first diff we can show for a tool call: an ACP diff block, else the result's diff section. */
function firstDiff(item) {
	const blocks = diffBlocks(item)
	if (blocks.length) return diffLines(blocks[0].oldText ?? "", blocks[0].newText ?? "")
	const section = extractDiffSection(outputText(item))
	return section ? parseLooseDiff(section) : null
}

function editsOf(input) {
	if (!input || typeof input !== "object") return []
	const files = Array.isArray(input.files) ? input.files : input.path ? [input] : []
	const edits = []
	for (const file of files) {
		for (const edit of Array.isArray(file.edits) ? file.edits : []) {
			const path = file.path ?? null
			if (edit.anchor === undefined && (edit.search !== undefined || edit.old_string !== undefined)) {
				edits.push({ path, oldText: edit.search ?? edit.old_string ?? "", newText: edit.replace ?? edit.new_string ?? "" })
				continue
			}
			const type = edit.edit_type ?? "replace"
			const anchor = anchorText(edit.anchor)
			const endAnchor = edit.end_anchor ? anchorText(edit.end_anchor) : null
			const text = edit.text ?? edit.replace ?? edit.new_string ?? ""
			if (type === "insert_after") edits.push({ path, oldText: anchor, newText: `${anchor}\n${text}` })
			else if (type === "insert_before") edits.push({ path, oldText: anchor, newText: `${text}\n${anchor}` })
			else edits.push({ path, oldText: endAnchor ? `${anchor}\n${endAnchor}` : anchor, newText: text })
		}
	}
	return edits
}

export function toolIconName(name) {
	if (!name) return "bolt"
	if (name === "execute_command") return "terminal"
	if (name === "read_file") return "file"
	if (name === "write_to_file" || name === "edit_file") return "edit"
	if (name === "search_files" || name === "list_files") return "search"
	if (name === "use_skill") return "star"
	if (name === "subagents") return "grid"
	if (name === "respond") return "sparkle"
	if (name.startsWith("mcp_")) return "globe"
	return "bolt"
}

export function toolTitle(item) {
	if (item.title) return item.title
	const input = item.rawInput
	switch (item.name) {
		case "read_file":
		case "write_to_file":
		case "edit_file":
		case "list_files":
			return pathsOf(input).join(", ")
		case "execute_command":
			return commandsOf(input)[0] ?? ""
		case "search_files":
			return input?.regex ?? ""
		case "use_skill":
			return input?.skill_name ?? ""
		default:
			return item.name?.startsWith("mcp_") ? (input?.tool ?? "") : ""
	}
}

function rowNode(row, numbers, language) {
	if (row.type === "hunk") return el("div", { class: "diff-row hunk" }, el("span", { class: "tx" }, row.text))
	const text =
		language && language !== "plain"
			? el("span", { class: "tx", html: highlight(row.text, language) })
			: el("span", { class: "tx" }, row.text)
	return el(
		"div",
		{ class: `diff-row ${row.type}` },
		el("span", { class: "ln" }, numbers ? (row.oldNo ?? "") : ""),
		el("span", { class: "ln" }, numbers ? (row.newNo ?? "") : ""),
		el("span", { class: "mk" }, row.type === "add" ? "+" : row.type === "del" ? "-" : " "),
		text,
	)
}

function diffNode(path, diff, { numbers = true } = {}) {
	const rows = diff?.rows ?? []
	const shown = rows.slice(0, MAX_DIFF_ROWS)
	const language = languageForPath(path)
	const wrap = el(
		"div",
		{ class: "code-block diff wrap" },
		el(
			"div",
			{ class: "diff-head" },
			el("span", { class: "path" }, path ?? "file"),
			el(
				"span",
				{ class: "diff-stat" },
				el("span", { class: "add" }, `+${diff?.added ?? 0}`),
				el("span", { class: "del" }, `-${diff?.removed ?? 0}`),
			),
			codeActionsNode({ wrap: true }),
		),
		...shown.map((row) => rowNode(row, numbers, language)),
	)
	if (rows.length > shown.length) {
		wrap.append(el("div", { class: "diff-row hunk" }, el("span", { class: "tx" }, `… ${rows.length - shown.length} more lines`)))
	}
	return wrap
}

function kvNode(pairs) {
	const list = el("dl", { class: "kv" })
	for (const [key, value] of pairs) {
		if (value === undefined || value === null || value === "") continue
		list.append(el("dt", {}, key), el("dd", {}, String(value)))
	}
	return list
}

function jsonNode(value) {
	const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
	return codeBlockNode(clip(text), "json", { extraClass: "tool-code" })
}

function textNode(text, language) {
	const value = clip(text)
	return codeBlockNode(value, language ?? detectLanguage(value), { extraClass: "tool-code" })
}

function terminalNode(commands, output) {
	const wrap = el("div", { class: "code-block term" })
	wrap.append(el("div", { class: "code-head" }, el("span", { class: "code-lang" }, "shell"), codeActionsNode()))
	for (const command of commands) {
		wrap.append(
			el(
				"div",
				{ class: "term-cmd" },
				el("span", { class: "prompt" }, "$"),
				el("code", { class: "language-bash", html: highlight(command, "bash") }),
			),
		)
	}
	if (output) wrap.append(el("pre", { class: "code-pre term-out" }, el("code", { class: "language-plain" }, clip(output))))
	return wrap
}

/** Build the body of a tool card. */
export function buildToolBody(item) {
	const fragment = document.createDocumentFragment()
	const input = item.rawInput && typeof item.rawInput === "object" ? item.rawInput : null
	const output = outputText(item)
	const name = item.name ?? ""
	const diffs = diffBlocks(item)

	for (const block of diffs) {
		fragment.append(diffNode(block.path, diffLines(block.oldText ?? "", block.newText ?? "")))
	}

	if (!diffs.length) {
		const section = extractDiffSection(output)
		const loose = section ? parseLooseDiff(section) : null
		if (loose) {
			const summary = output.split("\n")[0].trim()
			if (summary) fragment.append(el("div", { class: "tool-note" }, summary.slice(0, 200)))
			fragment.append(diffNode(pathOf(input), loose, { numbers: false }))
			return fragment
		}
		if (name === "write_to_file") {
			fragment.append(diffNode(pathOf(input), diffLines("", input?.content ?? input?.text ?? "")))
			return fragment
		}
		if (name === "edit_file") {
			const edits = editsOf(input)
			if (edits.length) {
				for (const edit of edits) fragment.append(diffNode(edit.path, diffLines(edit.oldText, edit.newText)))
				return fragment
			}
		}
	}

	if (name === "execute_command") {
		fragment.append(terminalNode(commandsOf(input), output))
		return fragment
	}

	if (name === "read_file") {
		fragment.append(kvNode([["paths", pathsOf(input).join(", ")]]))
		if (output) fragment.append(textNode(output, languageForPath(pathsOf(input)[0])))
		return fragment
	}

	if (name === "search_files" || name === "list_files") {
		fragment.append(
			kvNode([
				["regex", input?.regex],
				["pattern", input?.file_pattern],
				["paths", pathsOf(input).join(", ")],
				["context", input?.context_lines],
				["recursive", input?.recursive === undefined ? null : String(Boolean(input.recursive))],
			]),
		)
		if (output) fragment.append(textNode(output))
		return fragment
	}

	if (name === "use_skill") {
		fragment.append(kvNode([["skill", input?.skill_name]]))
		if (output) fragment.append(textNode(output))
		return fragment
	}

	if (name.startsWith("mcp_")) {
		fragment.append(kvNode([["server", name.slice(4)], ["tool", input?.tool ?? input?.name]]))
		if (input?.args !== undefined) {
			let args = input.args
			if (typeof args === "string") {
				try {
					args = JSON.parse(args)
				} catch {
					// leave it as text
				}
			}
			fragment.append(typeof args === "string" ? textNode(args) : jsonNode(args))
		} else if (input) {
			fragment.append(jsonNode(input))
		}
		if (output) fragment.append(textNode(output))
		return fragment
	}

	if (input) {
		const scalars = []
		const blocks = []
		for (const [key, value] of Object.entries(input)) {
			if (value === null || value === undefined || value === "") continue
			if (typeof value === "object") {
				blocks.push([key, value])
				continue
			}
			const text = String(value)
			if (text.length > MAX_KV_VALUE) blocks.push([key, text])
			else scalars.push([key, text])
		}
		if (scalars.length) fragment.append(kvNode(scalars))
		for (const [key, value] of blocks) {
			fragment.append(el("div", { class: "tool-note" }, key))
			fragment.append(typeof value === "string" ? textNode(value) : jsonNode(value))
		}
	} else if (typeof item.rawInput === "string" && item.rawInput) {
		fragment.append(textNode(item.rawInput))
	}

	if (output) fragment.append(textNode(output))
	return fragment
}

/** Short right-aligned summary for the card header. */
export function toolMeta(item) {
	const parts = []
	const diff = firstDiff(item)
	if (diff) parts.push(`+${diff.added} -${diff.removed}`)
	if (item.startedAt && item.endedAt) {
		const ms = item.endedAt - item.startedAt
		parts.push(ms < 1000 ? `${Math.max(1, Math.round(ms))}ms` : `${(ms / 1000).toFixed(1)}s`)
	}
	return parts.join(" · ")
}

/** Whether the body is long enough to deserve a show more / show less control. */
export function toolBodyIsLong(item) {
	if (diffBlocks(item).length) return true
	const diff = firstDiff(item)
	if (diff && diff.rows.length > 12) return true
	return outputText(item).length > 700
}

/** Natural-language summary of a tool call, worded the way Zed words its rows. */
export function describeTool(item, hint = null) {
	const name = item.name ?? "tool"
	const input = item.rawInput && typeof item.rawInput === "object" ? item.rawInput : null
	const status = item.status ?? "pending"
	const path = pathOf(input) ?? hint
	const file = path ? basename(path) : null
	const target = file ?? path ?? "file"
	const done = status === "completed" || status === "failed"
	const verb = (past, present) => (done ? past : present)

	if (name === "execute_command") {
		const commands = commandsOf(input)
		return { kind: "run", icon: "terminal", text: commands.join(" && ") || item.title || "command", path: null }
	}
	if (name.startsWith("mcp_")) {
		const server = name.slice(4)
		const tool = input?.tool ?? input?.name ?? ""
		return { kind: "tool", icon: "globe", text: tool ? `${server}: ${tool}` : server, path: null }
	}
	if (name === "edit_file" || name === "edit_ast") {
		const edits = editsOf(input).length
		const count = edits ? ` — ${edits} edit${edits === 1 ? "" : "s"} applied` : ""
		return { kind: "file", icon: "edit", text: `${verb("Edited", "Editing")} ${target}${count}`, path }
	}
	if (name === "write_to_file") return { kind: "file", icon: "file", text: `${verb("Wrote", "Writing")} ${target}`, path }
	if (name === "read_file") {
		const from = Number(input?.start_line ?? input?.startLine ?? 0)
		const to = Number(input?.end_line ?? input?.endLine ?? 0)
		const range = from && to ? ` lines ${from}-${to}` : ""
		const text = range ? `${verb("Read", "Reading")}${range} from ${target}` : `${verb("Read", "Reading")} ${target}`
		return { kind: "file", icon: "file", text, path }
	}
	if (name === "delete_file" || name === "delete") return { kind: "file", icon: "trash", text: `${verb("Deleted", "Deleting")} ${target}`, path }
	if (name === "search_files") {
		const regex = input?.regex ? ` /${input.regex}/` : " matches"
		const where = pathsOf(input).join(", ") || "the workspace"
		return { kind: "search", icon: "search", text: `${verb("Searched", "Searching")} ${where} for${regex}`, path }
	}
	if (name === "list_files") return { kind: "search", icon: "folder", text: `${verb("Listed", "Listing")} ${path ?? "the workspace"}`, path }
	if (name === "use_skill") return { kind: "skill", icon: "star", text: `${verb("Used", "Using")} skill ${input?.skill_name ?? ""}`.trim(), path: null }
	if (name === "subagents") {
		const count = Array.isArray(input?.assignments) ? input.assignments.length : 0
		const text = count ? `${verb("Spawned", "Spawning")} ${count} agent${count === 1 ? "" : "s"}` : `${verb("Spawned", "Spawning")} agents`
		return { kind: "tool", icon: "grid", text, path: null }
	}
	if (name === "respond") return { kind: "other", icon: "sparkle", text: item.title || "Task completed", path: null }
	return { kind: "other", icon: toolIconName(name), text: item.title || name, path }
}
