// Environment resolution for the Dirac frontend server.
//
// Safety rule: the agent processes this server spawns NEVER share the live
// ~/.dirac directory used by the Zed ACP sessions. They get an isolated
// DIRAC_DIR (default ~/.dirac-frontend) that is seeded once from the live
// configuration (rules, tools, provider profile) but never from live session data.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const home = os.homedir()

export const LIVE_DIRAC_DIR = process.env.FRONTEND_LIVE_DIRAC_DIR ?? path.join(home, ".dirac")
export const ISOLATED_DIRAC_DIR = process.env.FRONTEND_DIRAC_DIR ?? path.join(home, ".dirac-frontend")
export const FRONTEND_STATE_FILE = path.join(ISOLATED_DIRAC_DIR, "frontend-state.json")

const CONFIG_ENTRIES = ["Rules", "Workflows", "Hooks", "tools", "mcp", "openai-compatible.template.md"]
const DATA_ENTRIES = ["globalState.json", "secrets.json"]

/** Locate the Dirac CLI entry point (cli.mjs) to spawn. */
export function resolveCliPath() {
	const candidates = []
	if (process.env.DIRAC_CLI_PATH) candidates.push(process.env.DIRAC_CLI_PATH)
	candidates.push(path.join(REPO_ROOT, "cli", "dist", "cli.mjs"))
	candidates.push(
		path.join(
			home,
			"AppData",
			"Local",
			"Zed",
			"external_agents",
			"registry",
			"npx",
			"dirac",
			"node_modules",
			"dirac-cli",
			"dist",
			"cli.mjs",
		),
	)
	for (const candidate of candidates) {
		if (candidate && fs.existsSync(candidate)) return candidate
	}
	throw new Error(
		`Could not find a Dirac CLI build. Set DIRAC_CLI_PATH, or build this repo (npm run cli:build). Looked in:\n${candidates.join("\n")}`,
	)
}

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

/** Environment for spawned agent processes: isolated state, no auto-update. */
export function agentEnv(extra = {}) {
	return {
		...process.env,
		DIRAC_DIR: ISOLATED_DIRAC_DIR,
		DIRAC_DATA_DIR: path.join(ISOLATED_DIRAC_DIR, "data"),
		DIRAC_NO_AUTO_UPDATE: "1",
		...extra,
	}
}

/**
 * First-run seeding of the isolated Dirac home.
 * Copies configuration (rules, tools, provider profile incl. credentials) but never
 * live session data (tasks, journals, session configs, logs, task history).
 */
export function seedIsolatedDir({ log = () => {} } = {}) {
	if (process.env.FRONTEND_SEED === "0") {
		log("seeding disabled (FRONTEND_SEED=0)")
		return { seeded: false, copied: [] }
	}
	const copied = []
	fs.mkdirSync(path.join(ISOLATED_DIRAC_DIR, "data"), { recursive: true })

	for (const entry of CONFIG_ENTRIES) {
		const source = path.join(LIVE_DIRAC_DIR, entry)
		const target = path.join(ISOLATED_DIRAC_DIR, entry)
		if (!fs.existsSync(source) || fs.existsSync(target)) continue
		fs.cpSync(source, target, { recursive: true })
		copied.push(entry)
	}
	for (const entry of DATA_ENTRIES) {
		const source = path.join(LIVE_DIRAC_DIR, "data", entry)
		const target = path.join(ISOLATED_DIRAC_DIR, "data", entry)
		if (!fs.existsSync(source) || fs.existsSync(target)) continue
		fs.cpSync(source, target)
		copied.push(`data/${entry}`)
	}
	if (copied.length) log(`seeded isolated Dirac home with: ${copied.join(", ")}`)
	return { seeded: copied.length > 0, copied }
}
