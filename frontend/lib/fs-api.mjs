// Filesystem helpers for the file tree, the preview editor and the project picker.
// The server binds to 127.0.0.1 only; these endpoints expose the local filesystem to the
// user's own browser session, which is the same trust level as the agent's own tools.

import fs from "node:fs"
import path from "node:path"

const IGNORED = new Set([
	".git",
	"node_modules",
	"dist",
	"dist-standalone",
	"out",
	"build",
	".next",
	"coverage",
	".venv",
	"venv",
	"__pycache__",
	"target",
	".turbo",
	".cache",
	".tmp",
])

const LANGUAGE_BY_EXTENSION = {
	".js": "javascript",
	".mjs": "javascript",
	".cjs": "javascript",
	".jsx": "jsx",
	".ts": "typescript",
	".mts": "typescript",
	".cts": "typescript",
	".tsx": "tsx",
	".json": "json",
	".json5": "json5",
	".jsonc": "json",
	".css": "css",
	".scss": "scss",
	".less": "less",
	".html": "markup",
	".htm": "markup",
	".xml": "markup",
	".svg": "markup",
	".md": "markdown",
	".markdown": "markdown",
	".py": "python",
	".rb": "ruby",
	".rs": "rust",
	".go": "go",
	".java": "java",
	".c": "c",
	".h": "c",
	".cpp": "cpp",
	".cc": "cpp",
	".hpp": "cpp",
	".cs": "csharp",
	".php": "php",
	".lua": "lua",
	".swift": "swift",
	".kt": "kotlin",
	".sql": "sql",
	".sh": "bash",
	".bash": "bash",
	".zsh": "bash",
	".ps1": "powershell",
	".yml": "yaml",
	".yaml": "yaml",
	".toml": "toml",
	".ini": "ini",
	".graphql": "graphql",
	".gql": "graphql",
	".dockerfile": "docker",
	".diff": "diff",
	".patch": "diff",
}

export function languageForPath(filePath) {
	const base = path.basename(filePath).toLowerCase()
	if (base === "dockerfile") return "docker"
	if (base === "makefile") return "makefile"
	if (base.startsWith(".env")) return "ini"
	return LANGUAGE_BY_EXTENSION[path.extname(base)] ?? "plain"
}

function entriesOf(directory, { dirsOnly = false } = {}) {
	const entries = []
	let dirents
	try {
		dirents = fs.readdirSync(directory, { withFileTypes: true })
	} catch (error) {
		throw new Error(`Cannot read directory: ${error.message}`)
	}
	for (const dirent of dirents) {
		if (IGNORED.has(dirent.name)) continue
		const isDirectory = dirent.isDirectory()
		if (dirsOnly && !isDirectory) continue
		const fullPath = path.join(directory, dirent.name)
		let stats = null
		try {
			stats = fs.statSync(fullPath)
		} catch {
			continue
		}
		entries.push({
			name: dirent.name,
			path: fullPath,
			type: isDirectory ? "dir" : "file",
			size: isDirectory ? null : stats.size,
			mtime: stats.mtimeMs,
			hidden: dirent.name.startsWith("."),
		})
	}
	entries.sort((a, b) => {
		if (a.type !== b.type) return a.type === "dir" ? -1 : 1
		return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
	})
	return entries
}

function parentOf(directory) {
	const parent = path.dirname(directory)
	return parent === directory ? null : parent
}

/** Existing drive roots, so a picker can move between drives. */
function driveRoots() {
	if (process.platform !== "win32") return []
	const roots = []
	for (let code = 65; code <= 90; code++) {
		const root = `${String.fromCharCode(code)}:\\`
		try {
			if (fs.existsSync(root)) roots.push(root)
		} catch {
			// an unreadable drive is simply not offered
		}
	}
	return roots
}

export function browseDirectories(input) {
	const directory = input ? path.resolve(input) : process.cwd()
	if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
		throw new Error(`Not a directory: ${directory}`)
	}
	return { path: directory, parent: parentOf(directory), drives: driveRoots(), entries: entriesOf(directory, { dirsOnly: true }) }
}

export function listDirectory(input) {
	const directory = path.resolve(input)
	if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
		throw new Error(`Not a directory: ${directory}`)
	}
	return { path: directory, parent: parentOf(directory), entries: entriesOf(directory) }
}

export function readFileText(input, maxBytes = 1_000_000) {
	const filePath = path.resolve(input)
	const stats = fs.statSync(filePath)
	if (stats.isDirectory()) throw new Error(`Is a directory: ${filePath}`)
	const handle = fs.openSync(filePath, "r")
	try {
		const length = Math.min(stats.size, maxBytes)
		const buffer = Buffer.alloc(length)
		fs.readSync(handle, buffer, 0, length, 0)
		const binary = buffer.includes(0)
		return {
			path: filePath,
			name: path.basename(filePath),
			size: stats.size,
			mtime: stats.mtimeMs,
			truncated: stats.size > maxBytes,
			binary,
			language: languageForPath(filePath),
			content: binary ? "" : buffer.toString("utf8"),
		}
	} finally {
		fs.closeSync(handle)
	}
}

const INDEX_TTL_MS = 15_000
const indexCache = new Map()

/** Walk the project once and keep the file list for a short while; typing filters this index. */
function fileIndex(base, { maxDepth = 6, maxEntries = 6000 } = {}) {
	const cached = indexCache.get(base)
	if (cached && Date.now() - cached.builtAt < INDEX_TTL_MS) return cached.entries

	const entries = []
	const queue = [{ dir: base, depth: 0 }]
	let scanned = 0
	while (queue.length && scanned < maxEntries) {
		const { dir, depth } = queue.shift()
		let dirents
		try {
			dirents = fs.readdirSync(dir, { withFileTypes: true })
		} catch {
			continue
		}
		for (const dirent of dirents) {
			if (IGNORED.has(dirent.name)) continue
			scanned += 1
			if (scanned > maxEntries) break
			const full = path.join(dir, dirent.name)
			if (dirent.isDirectory()) {
				if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 })
				continue
			}
			if (!dirent.isFile()) continue
			entries.push({
				name: dirent.name,
				path: full,
				relative: path.relative(base, full).split(path.sep).join("/"),
				type: "file",
			})
		}
	}
	indexCache.set(base, { builtAt: Date.now(), entries })
	return entries
}

/** Bounded recursive file search for the composer's @ picker. */
export function searchFiles(root, query = "", { limit = 40, maxDepth = 6, maxEntries = 6000 } = {}) {
	const base = path.resolve(root ?? "")
	if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) {
		throw new Error(`Not a directory: ${base}`)
	}
	const needle = String(query ?? "").trim().toLowerCase()
	const all = fileIndex(base, { maxDepth, maxEntries })
	const results = needle ? all.filter((entry) => entry.relative.toLowerCase().includes(needle)) : all.slice()

	const score = (entry) => {
		if (!needle) return entry.relative.length / 100
		const entryBase = entry.name.toLowerCase()
		if (entryBase.startsWith(needle)) return 0
		if (entryBase.includes(needle)) return 1
		return 2 + entry.relative.length / 100
	}
	results.sort((a, b) => score(a) - score(b) || a.relative.localeCompare(b.relative))
	return { root: base, query: needle, entries: results.slice(0, limit) }
}
