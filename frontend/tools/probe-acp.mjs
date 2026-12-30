// Diagnostic probe: spawn the Dirac ACP agent against the isolated Dirac home and
// print the protocol surface (initialize, session/new, session/list, optional prompt).
//
// Usage: node frontend/tools/probe-acp.mjs [cwd] [promptText]

import { AcpConnection } from "../lib/acp.mjs"
import { agentEnv, ISOLATED_DIRAC_DIR, resolveCliPath, seedIsolatedDir } from "../lib/env.mjs"

const cwd = process.argv[2] ?? process.cwd()
const promptText = process.argv[3] ?? null
const log = (...args) => console.log(...args)

seedIsolatedDir({ log })
const cliPath = resolveCliPath()
log("cli:", cliPath)
log("isolated DIRAC_DIR:", ISOLATED_DIRAC_DIR)
log("cwd:", cwd)

const conn = new AcpConnection({
	command: process.execPath,
	args: [cliPath, "--acp"],
	env: agentEnv(),
	cwd,
}).start()

conn.on("stderr", (chunk) => process.stderr.write(`[agent stderr] ${chunk}`))
conn.on("protocolError", (info) => log("PROTOCOL ERROR", JSON.stringify(info).slice(0, 500)))
conn.on("exit", (info) => log("AGENT EXIT", JSON.stringify(info)))
conn.on("notification", ({ method, params }) => {
	if (method === "session/update") {
		log("UPDATE", JSON.stringify(params.update).slice(0, 700))
	} else {
		log("NOTIFICATION", method, JSON.stringify(params).slice(0, 300))
	}
})
conn.on("request", ({ method, params, respond, respondError }) => {
	log("AGENT->CLIENT REQUEST", method, JSON.stringify(params).slice(0, 400))
	if (method === "session/request_permission") {
		const allow = params.options?.find((o) => o.kind === "allow_always") ?? params.options?.[0]
		respond({ outcome: { outcome: "selected", optionId: allow?.optionId } })
		return
	}
	respondError(-32601, `method not found: ${method}`)
})

try {
	const init = await conn.request(
		"initialize",
		{
			protocolVersion: 1,
			clientCapabilities: {
				fs: { readTextFile: false, writeTextFile: false },
				terminal: false,
				session: { configOptions: { boolean: {} } },
			},
			clientInfo: { name: "dirac-frontend-probe", version: "0.1.0" },
		},
		{ timeoutMs: 120000 },
	)
	log("INIT", JSON.stringify(init).slice(0, 1800))

	const created = await conn.request("session/new", { cwd, mcpServers: [] }, { timeoutMs: 180000 })
	log("NEW SESSION", JSON.stringify(created).slice(0, 3500))

	try {
		const list = await conn.request("session/list", {}, { timeoutMs: 60000 })
		log("LIST", JSON.stringify(list).slice(0, 1500))
	} catch (error) {
		log("LIST FAILED", error.message)
	}

	if (promptText) {
		const result = await conn.request(
			"session/prompt",
			{ sessionId: created.sessionId, prompt: [{ type: "text", text: promptText }] },
			{ timeoutMs: 300000 },
		)
		log("PROMPT RESULT", JSON.stringify(result).slice(0, 600))
	}
} catch (error) {
	log("PROBE ERROR", error?.message ?? error)
} finally {
	conn.kill()
}
