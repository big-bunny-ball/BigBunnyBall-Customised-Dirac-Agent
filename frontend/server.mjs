// Dirac frontend server: static UI + JSON API + SSE event stream.
// Zero dependencies. Binds to 127.0.0.1 by default.
//
// Safety: every agent process is spawned with an isolated DIRAC_DIR (see lib/env.mjs),
// so nothing here can write to the live ~/.dirac used by the Zed ACP sessions.

import { spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { AgentManager } from "./lib/agent-manager.mjs"
import { listSessions, readTranscript, transcriptToMarkdown } from "./lib/dirac-data.mjs"
import { agentEnv, ISOLATED_DIRAC_DIR, LIVE_DIRAC_DIR, resolveCliPath, seedIsolatedDir } from "./lib/env.mjs"
import { applyContextSettings, applyToggle, collectExtensions, readContextSettings } from "./lib/extensions.mjs"
import { showTurnToast } from "./lib/notify.mjs"
import { browseDirectories, listDirectory, readFileText, searchFiles } from "./lib/fs-api.mjs"
import { purgeSession } from "./lib/purge.mjs"
import { addProject, readState, removeProject, removeSessionOverride, samePath, setSessionOverride } from "./lib/state.mjs"

const PORT = Number(process.env.FRONTEND_PORT ?? 4179)
const HOST = process.env.FRONTEND_HOST ?? "127.0.0.1"
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public")
const LOG_FILE = path.join(ISOLATED_DIRAC_DIR, "frontend-server.log")

const MIME = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
}

function log(message) {
	const line = `${new Date().toISOString()} ${message}`
	console.log(line)
	try {
		fs.mkdirSync(ISOLATED_DIRAC_DIR, { recursive: true })
		fs.appendFileSync(LOG_FILE, `${line}\n`)
	} catch {
		// logging must never break the server
	}
}

seedIsolatedDir({ log })
const manager = new AgentManager({ log })
const sseClients = new Set()

function broadcast(event) {
	const payload = `data: ${JSON.stringify(event)}\n\n`
	for (const client of sseClients) {
		try {
			client.write(payload)
		} catch {
			sseClients.delete(client)
		}
	}
}
manager.on("event", (event) => {
	broadcast(event)
	if (["status", "prompt_done", "agent_exit"].includes(event.type)) broadcast({ type: "sessions_changed" })
	// One native Windows toast per turn that finished on its own.
	if (event.type === "prompt_done" && event.stopReason !== "cancelled") showTurnToast({ log })
})

function ownSessions() {
	const state = readState()
	return listSessions({
		diracDir: ISOLATED_DIRAC_DIR,
		source: "frontend",
		overrides: state.sessions,
		inMemory: manager.listRunning(),
	})
}

function liveSessions() {
	// Zed sessions are never listed: the app owns its own sessions.
	return []
}

function snapshot() {
	const state = readState()
	return { projects: state.projects, sessions: [...ownSessions(), ...liveSessions()] }
}

function sendJson(res, status, body) {
	const payload = JSON.stringify(body)
	res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
	res.end(payload)
}

function readBody(req, maxBytes = 1_000_000) {
	return new Promise((resolve, reject) => {
		const chunks = []
		let size = 0
		req.on("data", (chunk) => {
			size += chunk.length
			if (size > maxBytes) {
				reject(new Error("Request body too large"))
				req.destroy()
				return
			}
			chunks.push(chunk)
		})
		req.on("end", () => {
			if (!chunks.length) return resolve({})
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))
			} catch {
				reject(new Error("Invalid JSON body"))
			}
		})
		req.on("error", reject)
	})
}

function serveStatic(res, pathname) {
	const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "")
	const file = path.resolve(PUBLIC_DIR, relative)
	if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
		sendJson(res, 403, { error: "Forbidden" })
		return
	}
	if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
		sendJson(res, 404, { error: "Not found" })
		return
	}
	res.writeHead(200, {
		"content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
		"cache-control": "no-store",
	})
	fs.createReadStream(file).pipe(res)
}

function handleSse(req, res) {
	res.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-store",
		connection: "keep-alive",
		"x-accel-buffering": "no",
	})
	res.write(`data: ${JSON.stringify({ type: "hello", serverTime: Date.now() })}\n\n`)
	sseClients.add(res)
	const heartbeat = setInterval(() => {
		try {
			res.write(": keepalive\n\n")
		} catch {
			clearInterval(heartbeat)
			sseClients.delete(res)
		}
	}, 15000)
	req.on("close", () => {
		clearInterval(heartbeat)
		sseClients.delete(res)
	})
}

async function handleApi(req, res, url) {
	const { pathname, searchParams } = url
	const method = req.method ?? "GET"
	const segments = pathname.split("/").filter(Boolean) // ["api", ...]

	// The server is local-only, but any page the user visits could still post to it. Reject
	// cross-origin requests and non-JSON bodies before anything is acted on.
	const origin = req.headers.origin
	if (origin && origin !== `http://127.0.0.1:${PORT}` && origin !== `http://localhost:${PORT}`) {
		return sendJson(res, 403, { error: "Cross-origin requests are not allowed" })
	}
	if (method === "POST") {
		const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase()
		if (type !== "application/json") return sendJson(res, 415, { error: "Requests must use content-type: application/json" })
	}

	if (method === "GET" && pathname === "/api/health") {
		return sendJson(res, 200, {
			ok: true,
			port: PORT,
			cliPath: resolveCliPath(),
			isolatedDir: ISOLATED_DIRAC_DIR,
			liveDir: LIVE_DIRAC_DIR,
			running: manager.listRunning(),
		})
	}
	if (method === "GET" && pathname === "/api/state") return sendJson(res, 200, snapshot())
	if (method === "GET" && pathname === "/api/events") return handleSse(req, res)

	if (method === "GET" && pathname === "/api/extensions") {
		return sendJson(res, 200, collectExtensions({ diracDir: ISOLATED_DIRAC_DIR, projects: readState().projects }))
	}
	if (method === "POST" && pathname === "/api/extensions/toggle") {
		const body = await readBody(req)
		const extensions = applyToggle({
			diracDir: ISOLATED_DIRAC_DIR,
			projects: readState().projects,
			kind: body.kind,
			id: body.id,
			enabled: body.enabled,
		})
		manager.restartIdle()
		broadcast({ type: "extensions_changed" })
		return sendJson(res, 200, extensions)
	}

	if (method === "GET" && pathname === "/api/settings/context") {
		return sendJson(res, 200, readContextSettings(ISOLATED_DIRAC_DIR))
	}
	if (method === "POST" && pathname === "/api/settings/context") {
		const body = await readBody(req)
		let settings
		try {
			settings = applyContextSettings(ISOLATED_DIRAC_DIR, { contextWindow: body.contextWindow, condenseAt: body.condenseAt })
		} catch (error) {
			return sendJson(res, 400, { error: error?.message ?? String(error) })
		}
		// The agent only reads these at startup, so reload the session that asked and any idle ones.
		if (body.sessionId) manager.restart(String(body.sessionId))
		manager.restartIdle()
		broadcast({ type: "sessions_changed" })
		return sendJson(res, 200, settings)
	}

	if (method === "POST" && pathname === "/api/projects") {
		const body = await readBody(req)
		addProject(body.path)
		broadcast({ type: "sessions_changed" })
		return sendJson(res, 200, snapshot())
	}
	if (method === "DELETE" && pathname === "/api/projects") {
		const body = await readBody(req)
		removeProject(body.path)
		broadcast({ type: "sessions_changed" })
		return sendJson(res, 200, snapshot())
	}

	if (method === "POST" && pathname === "/api/sessions") {
		const body = await readBody(req)
		const cwd = body.projectPath ?? body.cwd
		if (!cwd) throw new Error("projectPath is required")
		const session = await manager.createSession(cwd)
		broadcast({ type: "sessions_changed" })
		return sendJson(res, 200, manager.summary(session))
	}

	if (segments[0] === "api" && segments[1] === "sessions" && segments[2]) {
		const sessionId = decodeURIComponent(segments[2])
		const action = segments[3]
		const source = searchParams.get("source") === "zed" ? "zed" : "frontend"
		const diracDir = source === "zed" ? LIVE_DIRAC_DIR : ISOLATED_DIRAC_DIR

		if (method === "POST" && action === "open") {
			const body = await readBody(req)
			const session = await manager.openSession(sessionId, body.cwd)
			return sendJson(res, 200, manager.summary(session))
		}
		if (method === "POST" && action === "prompt") {
			const body = await readBody(req, 25_000_000)
			const check = manager.canPrompt(sessionId)
			if (!check.ok) return sendJson(res, 409, { error: check.reason })
			const parts = Array.isArray(body.parts)
				? body.parts
						.filter((part) => part && (part.type === "text" || (part.type === "image" && typeof part.data === "string" && typeof part.mimeType === "string")))
						.slice(0, 40)
				: []
			manager.prompt(sessionId, body.text, parts).catch((error) => log(`[prompt] ${sessionId}: ${error?.message ?? error}`))
			return sendJson(res, 202, { accepted: true })
		}
		if (method === "POST" && action === "cancel") {
			manager.cancel(sessionId)
			return sendJson(res, 200, { cancelled: true })
		}
		if (method === "POST" && action === "config") {
			const body = await readBody(req)
			const configOptions = await manager.setConfig(sessionId, body.configId, body.value)
			return sendJson(res, 200, { configOptions })
		}
		if (method === "POST" && action === "permission") {
			const body = await readBody(req)
			manager.respondPermission(sessionId, body.requestId, body.optionId ?? null)
			return sendJson(res, 200, { resolved: true })
		}
		if (method === "POST" && action === "rename") {
			const body = await readBody(req)
			const override = setSessionOverride(sessionId, { title: String(body.title ?? "").trim() || "Untitled session" })
			broadcast({ type: "sessions_changed" })
			return sendJson(res, 200, { sessionId, ...override })
		}
		if (method === "POST" && action === "archive") {
			const body = await readBody(req)
			const override = setSessionOverride(sessionId, { archived: Boolean(body.archived) })
			broadcast({ type: "sessions_changed" })
			return sendJson(res, 200, { sessionId, ...override })
		}
		if (method === "DELETE" && !action) {
			if (liveSessions().some((entry) => entry.sessionId === sessionId)) {
				return sendJson(res, 403, { error: "Zed sessions are read-only" })
			}
			const own = ownSessions().find((entry) => entry.sessionId === sessionId)
			if (!own) return sendJson(res, 404, { error: "Session not found" })
			try {
				if (own.projectPath) await manager.deleteSession(sessionId, own.projectPath)
			} catch (error) {
				log(`[delete] ${sessionId}: ${error?.message ?? error}`)
			}
			// Belt and braces: drop anything the agent left behind, and only in our own home.
			if (!samePath(ISOLATED_DIRAC_DIR, LIVE_DIRAC_DIR)) purgeSession(ISOLATED_DIRAC_DIR, sessionId)
			removeSessionOverride(sessionId)
			broadcast({ type: "sessions_changed" })
			return sendJson(res, 200, { deleted: true })
		}
		if (method === "GET" && (action === "transcript" || action === "markdown")) {
			const sessions = source === "zed" ? liveSessions() : ownSessions()
			const session = sessions.find((entry) => entry.sessionId === sessionId)
			if (!session) return sendJson(res, 404, { error: "Session not found" })
			const messages = readTranscript(diracDir, sessionId)
			if (action === "transcript") return sendJson(res, 200, { session, messages })
			const markdown = transcriptToMarkdown(session, messages)
			res.writeHead(200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" })
			return res.end(markdown)
		}
	}

	if (method === "GET" && pathname === "/api/fs/browse") {
		return sendJson(res, 200, browseDirectories(searchParams.get("path") || undefined))
	}
	if (method === "GET" && pathname === "/api/fs/list") {
		return sendJson(res, 200, listDirectory(searchParams.get("path")))
	}
	if (method === "GET" && pathname === "/api/fs/read") {
		return sendJson(res, 200, readFileText(searchParams.get("path")))
	}

	if (method === "POST" && pathname === "/api/fs/reveal") {
		const body = await readBody(req)
		const target = path.resolve(String(body.path ?? ""))
		if (!target || !fs.existsSync(target)) return sendJson(res, 404, { error: "Path not found" })
		const directory = fs.statSync(target).isDirectory() ? target : path.dirname(target)
		const opener = process.platform === "win32" ? "explorer" : process.platform === "darwin" ? "open" : "xdg-open"
		try {
			spawn(opener, [directory], { detached: true, stdio: "ignore" }).unref()
		} catch (error) {
			return sendJson(res, 500, { error: error?.message ?? String(error) })
		}
		return sendJson(res, 200, { revealed: directory })
	}

	if (method === "GET" && pathname === "/api/fs/raw") {
		const filePath = path.resolve(searchParams.get("path") ?? "")
		const types = {
			".png": "image/png",
			".jpg": "image/jpeg",
			".jpeg": "image/jpeg",
			".gif": "image/gif",
			".webp": "image/webp",
			".bmp": "image/bmp",
			".svg": "image/svg+xml",
			".ico": "image/x-icon",
			".avif": "image/avif",
		}
		const type = types[path.extname(filePath).toLowerCase()]
		if (!type) return sendJson(res, 415, { error: "Only images are served raw" })
		if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return sendJson(res, 404, { error: "File not found" })
		res.writeHead(200, { "content-type": type, "cache-control": "no-store" })
		fs.createReadStream(filePath).pipe(res)
		return
	}

	if (method === "GET" && pathname === "/api/fs/search") {
		return sendJson(res, 200, searchFiles(searchParams.get("root"), searchParams.get("q") ?? ""))
	}

	return sendJson(res, 404, { error: `No route for ${method} ${pathname}` })
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`)
	try {
		if (url.pathname.startsWith("/api/")) {
			await handleApi(req, res, url)
			return
		}
		if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" })
		serveStatic(res, url.pathname)
	} catch (error) {
		const message = error?.message ?? String(error)
		log(`[error] ${req.method} ${url.pathname}: ${message}`)
		if (!res.headersSent) sendJson(res, 400, { error: message })
		else res.end()
	}
})

server.listen(PORT, HOST, () => {
	log(`Dirac frontend listening on http://${HOST}:${PORT}`)
	log(`agent CLI: ${resolveCliPath()}`)
	log(`isolated DIRAC_DIR: ${ISOLATED_DIRAC_DIR} (live ${LIVE_DIRAC_DIR} is read-only here)`)
	log(`agent env: DIRAC_DIR=${agentEnv().DIRAC_DIR}`)
})

function shutdown() {
	log("shutting down")
	manager.shutdown()
	server.close(() => process.exit(0))
	setTimeout(() => process.exit(0), 2000).unref()
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

if (process.env.FRONTEND_OPEN === "1") {
	const opener = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open"
	const args = process.platform === "win32" ? ["/c", "start", "", `http://${HOST}:${PORT}`] : [`http://${HOST}:${PORT}`]
	setTimeout(() => {
		try {
			spawn(opener, args, { detached: true, stdio: "ignore" }).unref()
		} catch {
			// opening a browser is best effort
		}
	}, 900)
}
