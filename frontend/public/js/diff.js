// Line diffing: an LCS diff for edit/write tools and a parser for unified diffs.
// Both produce the same row shape so the renderer does not care where the diff came from.
// row = { type: "ctx" | "add" | "del" | "hunk", oldNo, newNo, text }

const MAX_CELLS = 2_000_000

function splitLines(text) {
	return String(text ?? "").replace(/\r\n/g, "\n").split("\n")
}

/** Collapse long runs of unchanged lines into a single "hunk" row. */
function collapseContext(rows, context = 3) {
	const out = []
	let run = []
	const flush = () => {
		if (run.length <= context * 2 + 1) {
			out.push(...run)
		} else {
			out.push(...run.slice(0, context))
			out.push({ type: "hunk", oldNo: null, newNo: null, text: `${run.length - context * 2} unchanged lines` })
			out.push(...run.slice(-context))
		}
		run = []
	}
	for (const row of rows) {
		if (row.type === "ctx") {
			run.push(row)
			continue
		}
		flush()
		out.push(row)
	}
	flush()
	return out
}

function naiveDiff(oldLines, newLines) {
	const rows = []
	oldLines.forEach((text, index) => rows.push({ type: "del", oldNo: index + 1, newNo: null, text }))
	newLines.forEach((text, index) => rows.push({ type: "add", oldNo: null, newNo: index + 1, text }))
	return rows
}

/** Diff two texts by line. Falls back to a whole-file replacement when the inputs are huge. */
export function diffLines(oldText, newText, { context = 3 } = {}) {
	const oldLines = splitLines(oldText)
	const newLines = splitLines(newText)

	let start = 0
	while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++
	let oldEnd = oldLines.length - 1
	let newEnd = newLines.length - 1
	while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
		oldEnd--
		newEnd--
	}

	const midOld = oldLines.slice(start, oldEnd + 1)
	const midNew = newLines.slice(start, newEnd + 1)
	const rows = []
	for (let index = 0; index < start; index++) {
		rows.push({ type: "ctx", oldNo: index + 1, newNo: index + 1, text: oldLines[index] })
	}

	if (midOld.length * midNew.length > MAX_CELLS) {
		rows.push(...naiveDiff(midOld, midNew).map((row) => ({ ...row, oldNo: row.oldNo ? row.oldNo + start : null, newNo: row.newNo ? row.newNo + start : null })))
	} else {
		const width = midNew.length + 1
		const table = new Uint32Array((midOld.length + 1) * width)
		for (let i = midOld.length - 1; i >= 0; i--) {
			for (let j = midNew.length - 1; j >= 0; j--) {
				table[i * width + j] =
					midOld[i] === midNew[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
			}
		}
		let i = 0
		let j = 0
		while (i < midOld.length && j < midNew.length) {
			if (midOld[i] === midNew[j]) {
				rows.push({ type: "ctx", oldNo: start + i + 1, newNo: start + j + 1, text: midOld[i] })
				i++
				j++
			} else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
				rows.push({ type: "del", oldNo: start + i + 1, newNo: null, text: midOld[i] })
				i++
			} else {
				rows.push({ type: "add", oldNo: null, newNo: start + j + 1, text: midNew[j] })
				j++
			}
		}
		while (i < midOld.length) {
			rows.push({ type: "del", oldNo: start + i + 1, newNo: null, text: midOld[i] })
			i++
		}
		while (j < midNew.length) {
			rows.push({ type: "add", oldNo: null, newNo: start + j + 1, text: midNew[j] })
			j++
		}
	}

	const tailOld = oldEnd + 1
	const tailNew = newEnd + 1
	const tailCount = oldLines.length - tailOld
	for (let index = 0; index < tailCount; index++) {
		rows.push({ type: "ctx", oldNo: tailOld + index + 1, newNo: tailNew + index + 1, text: oldLines[tailOld + index] })
	}

	return {
		rows: collapseContext(rows, context),
		added: rows.filter((row) => row.type === "add").length,
		removed: rows.filter((row) => row.type === "del").length,
	}
}

/** Parse a unified diff (git style) into rows. Returns null when the text is not a diff. */
export function parseUnifiedDiff(text) {
	const lines = splitLines(text)
	const rows = []
	let oldNo = 0
	let newNo = 0
	let seen = false
	for (const line of lines) {
		if (line.startsWith("@@")) {
			const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line)
			if (match) {
				oldNo = Number(match[1])
				newNo = Number(match[2])
				seen = true
			}
			rows.push({ type: "hunk", oldNo: null, newNo: null, text: line })
			continue
		}
		if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("diff ") || line.startsWith("index ")) continue
		if (!seen) continue
		if (line.startsWith("+")) {
			rows.push({ type: "add", oldNo: null, newNo: newNo++, text: line.slice(1) })
		} else if (line.startsWith("-")) {
			rows.push({ type: "del", oldNo: oldNo++, newNo: null, text: line.slice(1) })
		} else if (line.startsWith(" ")) {
			rows.push({ type: "ctx", oldNo: oldNo++, newNo: newNo++, text: line.slice(1) })
		}
	}
	if (!seen) return null
	return {
		rows,
		added: rows.filter((row) => row.type === "add").length,
		removed: rows.filter((row) => row.type === "del").length,
	}
}

/** True when a block of text looks like a unified diff. */
export function looksLikeDiff(text) {
	return /(^|\n)@@\s+-\d+/.test(String(text ?? ""))
}


/** Pull the "Diff (unanchored):" section out of a tool result, if there is one. */
export function extractDiffSection(text) {
	const value = String(text ?? "")
	const match = /(^|\n)Diff(?: \(unanchored\))?:\r?\n/.exec(value)
	if (!match) return null
	const lines = value.slice(match.index + match[0].length).split("\n")
	const out = []
	for (const line of lines) {
		if (line === "---" || /^(Diagnostics:|files\[)/.test(line)) break
		out.push(line)
	}
	while (out.length && out[0] === "") out.shift()
	return out.join("\n")
}

/** Parse a diff without @@ headers: context lines start with a space, changes with +/-. */
export function parseLooseDiff(text) {
	const rows = []
	let oldNo = 0
	let newNo = 0
	for (const line of splitLines(text)) {
		if (line.startsWith("+") && !line.startsWith("+++")) {
			rows.push({ type: "add", oldNo: null, newNo: ++newNo, text: line.slice(1) })
		} else if (line.startsWith("-") && !line.startsWith("---")) {
			rows.push({ type: "del", oldNo: ++oldNo, newNo: null, text: line.slice(1) })
		} else if (line.startsWith(" ") || line === "") {
			rows.push({ type: "ctx", oldNo: ++oldNo, newNo: ++newNo, text: line.slice(1) })
		}
	}
	if (!rows.some((row) => row.type !== "ctx")) return null
	return {
		rows,
		added: rows.filter((row) => row.type === "add").length,
		removed: rows.filter((row) => row.type === "del").length,
	}
}
