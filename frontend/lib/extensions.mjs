// Extensions panel data: skills, registered tools (custom tools + MCP-backed tools) and rules.
// Reads the isolated Dirac home (the one our agent processes use) plus the project
// directories; toggles are written to the isolated globalState.json only.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const home = os.homedir()

const PROJECT_SKILL_DIRS = [".diracrules/skills", ".dirac/skills", ".claude/skills", ".ai/skills", ".agents/skills"]
const BUILTIN_SKILLS = [
	{ name: "architecture-board", description: "Built-in skill" },
	{ name: "new-tool", description: "Built-in skill" },
	{ name: "web-search", description: "Built-in skill" },
	{ name: "delete-tool", description: "Built-in skill" },
]

function globalStatePath(diracDir) {
	return path.join(diracDir, "data", "globalState.json")
}

export function readGlobalState(diracDir) {
	try {
		const file = globalStatePath(diracDir)
		if (!fs.existsSync(file)) return {}
		return JSON.parse(fs.readFileSync(file, "utf8"))
	} catch {
		return {}
	}
}

function writeGlobalState(diracDir, state) {
	const file = globalStatePath(diracDir)
	fs.mkdirSync(path.dirname(file), { recursive: true })
	const temporary = `${file}.${process.pid}.tmp`
	fs.writeFileSync(temporary, JSON.stringify(state, null, 2))
	fs.renameSync(temporary, file)
}

/** Short label for where something came from, e.g. ".agents/skills" or "~/.dirac/Rules". */
function originLabel(fullPath, root) {
	if (!root) return fullPath
	const relative = path.relative(root, fullPath)
	if (relative.startsWith("..")) return fullPath
	const normalised = relative.split(path.sep).join("/")
	if (root === home) return `~/${normalised}`
	return normalised
}

function parseFrontmatter(text) {
	const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
	if (!match) return {}
	const result = {}
	for (const line of match[1].split(/\r?\n/)) {
		const separator = line.indexOf(":")
		if (separator === -1) continue
		const key = line.slice(0, separator).trim()
		const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, "")
		if (key) result[key] = value
	}
	return result
}

function scanSkillsDirectory(directory, source, originRoot) {
	const skills = []
	let entries
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true })
	} catch {
		return skills
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		const skillFile = path.join(directory, entry.name, "SKILL.md")
		if (!fs.existsSync(skillFile)) continue
		let frontmatter = {}
		let body = ""
		try {
			const raw = fs.readFileSync(skillFile, "utf8")
			frontmatter = parseFrontmatter(raw.slice(0, 8000))
			body = raw
				.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, 400)
		} catch {
			// unreadable skill: still list it by folder name
		}
		skills.push({
			id: skillFile,
			name: frontmatter.name ?? entry.name,
			description: frontmatter.description ?? "",
			preview: frontmatter.description || body,
			source,
			origin: originLabel(directory, originRoot),
			path: skillFile,
		})
	}
	return skills
}

function scanToolDirectory(directory, source, originRoot) {
	const tools = []
	let entries
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true })
	} catch {
		return tools
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		const isMcp = entry.name.startsWith("mcp_")
		tools.push({
			id: entry.name,
			name: entry.name,
			kind: isMcp ? "mcp" : "custom",
			server: isMcp ? entry.name.slice(4) : null,
			description: isMcp ? `Tools exposed by the ${entry.name.slice(4)} MCP server` : "Custom tool",
			source,
			origin: originLabel(directory, originRoot),
			path: path.join(directory, entry.name),
		})
	}
	return tools
}

function scanRulesDirectory(directory, source, originRoot, { recursive = false } = {}) {
	const rules = []
	const walk = (current) => {
		let entries
		try {
			entries = fs.readdirSync(current, { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of entries) {
			const fullPath = path.join(current, entry.name)
			if (entry.isDirectory()) {
				if (recursive) walk(fullPath)
				continue
			}
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue
			let stats
			try {
				stats = fs.statSync(fullPath)
			} catch {
				continue
			}
			rules.push({
				id: fullPath,
				name: entry.name.replace(/\.md$/i, ""),
				file: entry.name,
				path: fullPath,
				source,
				origin: originLabel(directory, originRoot),
				createdAt: Math.min(stats.birthtimeMs || stats.mtimeMs, stats.mtimeMs),
				modifiedAt: stats.mtimeMs,
			})
		}
	}
	walk(directory)
	return rules.sort((a, b) => b.modifiedAt - a.modifiedAt)
}

const DEFAULT_CONTEXT_WINDOW = 960_000
const DEFAULT_CONDENSE_AT = 850_000
const MAX_CONTEXT_TOKENS = 10_000_000

function positiveInteger(value, label) {
	const number = Number(value)
	if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${label} must be a whole number above zero`)
	return number
}

/** The context window the agent believes it has, and the token count at which it condenses. */
export function readContextSettings(diracDir) {
	const state = readGlobalState(diracDir)
	const modelInfo = state.actModeOpenAiModelInfo ?? {}
	const limits = state.autoCondenseContextLimits ?? {}
	const contextWindow = Number(modelInfo.contextWindow)
	const condenseAt = Number(limits.openai)
	return {
		contextWindow: Number.isSafeInteger(contextWindow) && contextWindow > 0 ? contextWindow : DEFAULT_CONTEXT_WINDOW,
		condenseAt: Number.isSafeInteger(condenseAt) && condenseAt > 0 ? condenseAt : DEFAULT_CONDENSE_AT,
		defaults: { contextWindow: DEFAULT_CONTEXT_WINDOW, condenseAt: DEFAULT_CONDENSE_AT },
	}
}

/** Write both values into the isolated global state; the agent reads them at startup. */
export function applyContextSettings(diracDir, { contextWindow, condenseAt }) {
	const window = positiveInteger(contextWindow, "Max context window")
	const condense = positiveInteger(condenseAt, "Condense at")
	if (window > MAX_CONTEXT_TOKENS) throw new Error(`Max context window must be at most ${MAX_CONTEXT_TOKENS.toLocaleString("en-US")} tokens`)
	if (condense > window) throw new Error("Condense at must not exceed the max context window")

	const state = readGlobalState(diracDir)
	state.actModeOpenAiModelInfo = { ...(state.actModeOpenAiModelInfo ?? {}), contextWindow: window }
	if (state.planModeOpenAiModelInfo) {
		state.planModeOpenAiModelInfo = { ...state.planModeOpenAiModelInfo, contextWindow: window }
	}
	state.autoCondenseContextLimits = { ...(state.autoCondenseContextLimits ?? {}), openai: condense }
	writeGlobalState(diracDir, state)
	return readContextSettings(diracDir)
}

export function collectExtensions({ diracDir, projects = [] }) {
	const state = readGlobalState(diracDir)
	const skillToggles = state.globalSkillsToggles ?? {}
	const toolToggles = state.toolToggles ?? {}
	const globalRuleToggles = state.globalDiracRulesToggles ?? {}

	const skillsByName = new Map()
	const globalSkillDirs = [
		[path.join(diracDir, "skills"), "global", diracDir],
		[path.join(home, ".agents", "skills"), "global", home],
		[path.join(home, ".claude", "skills"), "global", home],
		[path.join(home, ".ai", "skills"), "global", home],
	]
	for (const [directory, source, originRoot] of globalSkillDirs) {
		for (const skill of scanSkillsDirectory(directory, source, originRoot)) skillsByName.set(skill.name, skill)
	}
	for (const project of projects) {
		for (const relative of PROJECT_SKILL_DIRS) {
			for (const skill of scanSkillsDirectory(path.join(project.path, relative), "project", project.path)) {
				if (!skillsByName.has(skill.name)) skillsByName.set(skill.name, skill)
			}
		}
	}
	const skills = [
		...BUILTIN_SKILLS.map((skill) => ({
			...skill,
			preview: skill.description,
			id: `<builtin>/${skill.name}/SKILL.md`,
			source: "builtin",
			origin: "built-in",
			enabled: true,
			toggleable: false,
		})),
		...[...skillsByName.values()].map((skill) => ({
			...skill,
			enabled: skillToggles[skill.id] !== false,
			toggleable: true,
		})),
	].sort((a, b) => a.name.localeCompare(b.name))

	const toolsById = new Map()
	for (const tool of scanToolDirectory(path.join(diracDir, "tools"), "global", diracDir)) toolsById.set(tool.id, tool)
	for (const project of projects) {
		for (const tool of scanToolDirectory(path.join(project.path, ".dirac", "tools"), "project", project.path)) {
			if (!toolsById.has(tool.id)) toolsById.set(tool.id, tool)
		}
	}
	const tools = [...toolsById.values()]
		.map((tool) => ({ ...tool, enabled: toolToggles[tool.id] !== false, toggleable: true }))
		.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))

	const globalRulesDir = path.join(diracDir, "Rules")
	const rules = [
		...scanRulesDirectory(globalRulesDir, "global", diracDir, { recursive: true }).map((rule) => ({
			...rule,
			enabled: globalRuleToggles[rule.path] !== false,
			toggleable: true,
		})),
		...projects.flatMap((project) => [
			...scanRulesDirectory(path.join(project.path, ".diracrules"), "project", project.path, { recursive: true }),
			...scanRulesDirectory(path.join(project.path, ".dirac", "rules"), "project", project.path),
		]).map((rule) => ({ ...rule, enabled: true, toggleable: false })),
	]

	return { skills, tools, rules }
}

/** Toggle a skill, tool or global rule. Returns the updated extension snapshot. */
export function applyToggle({ diracDir, projects, kind, id, enabled }) {
	if (typeof id !== "string" || !id) throw new Error("id is required")
	if (typeof enabled !== "boolean") throw new Error("enabled must be a boolean")
	const state = readGlobalState(diracDir)
	if (kind === "skill") {
		state.globalSkillsToggles = { ...(state.globalSkillsToggles ?? {}), [id]: enabled }
	} else if (kind === "tool") {
		state.toolToggles = { ...(state.toolToggles ?? {}), [id]: enabled }
	} else if (kind === "rule") {
		// Only rules inside our own isolated home may be toggled; project files are never touched.
		const rulesRoot = path.resolve(diracDir, "Rules")
		const target = path.resolve(id)
		const relative = path.relative(rulesRoot, target)
		if (relative.startsWith("..") || path.isAbsolute(relative)) {
			throw new Error("Only rules in the frontend's own Rules folder can be toggled")
		}
		state.globalDiracRulesToggles = { ...(state.globalDiracRulesToggles ?? {}), [target]: enabled }
	} else {
		throw new Error(`Unknown toggle kind: ${kind}`)
	}
	writeGlobalState(diracDir, state)
	return collectExtensions({ diracDir, projects })
}
