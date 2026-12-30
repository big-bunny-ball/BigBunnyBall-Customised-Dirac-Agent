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

function scanSkillsDirectory(directory, source) {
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
		try {
			frontmatter = parseFrontmatter(fs.readFileSync(skillFile, "utf8").slice(0, 4000))
		} catch {
			// unreadable skill: still list it by folder name
		}
		skills.push({
			id: skillFile,
			name: frontmatter.name ?? entry.name,
			description: frontmatter.description ?? "",
			source,
			path: skillFile,
		})
	}
	return skills
}

function scanToolDirectory(directory, source) {
	const tools = []
	let entries
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true })
	} catch {
		return tools
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		tools.push({
			id: entry.name,
			name: entry.name,
			kind: entry.name.startsWith("mcp_") ? "mcp" : "custom",
			source,
			path: path.join(directory, entry.name),
		})
	}
	return tools
}

function scanRulesDirectory(directory, source) {
	const rules = []
	let entries
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true })
	} catch {
		return rules
	}
	for (const entry of entries) {
		if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue
		const fullPath = path.join(directory, entry.name)
		let stats
		try {
			stats = fs.statSync(fullPath)
		} catch {
			continue
		}
		rules.push({
			name: entry.name.replace(/\.md$/i, ""),
			file: entry.name,
			path: fullPath,
			source,
			createdAt: Math.min(stats.birthtimeMs || stats.mtimeMs, stats.mtimeMs),
			modifiedAt: stats.mtimeMs,
		})
	}
	return rules.sort((a, b) => b.modifiedAt - a.modifiedAt)
}

export function collectExtensions({ diracDir, projects = [] }) {
	const state = readGlobalState(diracDir)
	const skillToggles = state.globalSkillsToggles ?? {}
	const toolToggles = state.toolToggles ?? {}

	const skillsByName = new Map()
	const globalSkillDirs = [
		[path.join(diracDir, "skills"), "global"],
		[path.join(home, ".agents", "skills"), "global"],
		[path.join(home, ".claude", "skills"), "global"],
		[path.join(home, ".ai", "skills"), "global"],
	]
	for (const [directory, source] of globalSkillDirs) {
		for (const skill of scanSkillsDirectory(directory, source)) skillsByName.set(skill.name, skill)
	}
	for (const project of projects) {
		for (const relative of PROJECT_SKILL_DIRS) {
			for (const skill of scanSkillsDirectory(path.join(project.path, relative), "project")) {
				if (!skillsByName.has(skill.name)) skillsByName.set(skill.name, skill)
			}
		}
	}
	const skills = [
		...BUILTIN_SKILLS.map((skill) => ({ ...skill, id: `<builtin>/${skill.name}/SKILL.md`, source: "builtin", enabled: true, toggleable: false })),
		...[...skillsByName.values()].map((skill) => ({
			...skill,
			enabled: skillToggles[skill.id] !== false,
			toggleable: true,
		})),
	].sort((a, b) => a.name.localeCompare(b.name))

	const toolsById = new Map()
	for (const tool of scanToolDirectory(path.join(diracDir, "tools"), "global")) toolsById.set(tool.id, tool)
	for (const project of projects) {
		for (const tool of scanToolDirectory(path.join(project.path, ".dirac", "tools"), "project")) {
			if (!toolsById.has(tool.id)) toolsById.set(tool.id, tool)
		}
	}
	const tools = [...toolsById.values()]
		.map((tool) => ({ ...tool, enabled: toolToggles[tool.id] !== false }))
		.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))

	const rules = [
		...scanRulesDirectory(path.join(diracDir, "Rules"), "global"),
		...projects.flatMap((project) => [
			...scanRulesDirectory(path.join(project.path, ".diracrules"), "project"),
			...scanRulesDirectory(path.join(project.path, ".dirac", "rules"), "project"),
		]),
	]

	return { skills, tools, rules }
}

/** Toggle a skill or tool. Returns the updated extension snapshot. */
export function applyToggle({ diracDir, projects, kind, id, enabled }) {
	if (typeof id !== "string" || !id) throw new Error("id is required")
	if (typeof enabled !== "boolean") throw new Error("enabled must be a boolean")
	const state = readGlobalState(diracDir)
	if (kind === "skill") {
		state.globalSkillsToggles = { ...(state.globalSkillsToggles ?? {}), [id]: enabled }
	} else if (kind === "tool") {
		state.toolToggles = { ...(state.toolToggles ?? {}), [id]: enabled }
	} else {
		throw new Error(`Unknown toggle kind: ${kind}`)
	}
	writeGlobalState(diracDir, state)
	return collectExtensions({ diracDir, projects })
}
