// Owns the Dirac ACP agent processes behind the frontend: one process per open session,
// all running against the isolated Dirac home. Emits "event" objects for the SSE stream.

import { EventEmitter } from "node:events"
import { AcpConnection } from "./acp.mjs"
import { agentEnv, resolveCliPath } from "./env.mjs"

const CLIENT_INFO = { name: "dirac-frontend", version: "0.1.0" }
const CLIENT_CAPABILITIES = {
	fs: { readTextFile: false, writeTextFile: false },
	terminal: false,
	session: { configOptions: { boolean: {} } },
}

export class AgentManager extends EventEmitter {
	#sessions = new Map()
	#nextPermissionId = 1
	#restarting = new Set()

	constructor({ log = () => {} } = {}) {
		super()
		this.log = log
		this.cliPath = resolveCliPath()
	}

	get sessions() {
		return this.#sessions
	}

	get(sessionId) {
		return this.#sessions.get(sessionId) ?? null
	}

	listRunning() {
		return [...this.#sessions.values()].map((session) => ({
			sessionId: session.sessionId,
			cwd: session.cwd,
			title: session.title,
			running: Boolean(session.conn),
			busy: session.busy,
			pid: session.conn?.pid ?? null,
		}))
	}

	summary(session) {
		return {
			sessionId: session.sessionId,
			cwd: session.cwd,
			title: session.title,
			running: Boolean(session.conn),
			busy: session.busy,
			configOptions: session.configOptions,
			modes: session.modes,
			currentModeId: session.currentModeId,
			usage: session.usage,
			pendingPermissions: [...session.pendingPermissions.keys()],
			openedWith: session.openedWith ?? null,
		}
	}

	async #spawn(cwd) {
		const conn = new AcpConnection({
			command: process.execPath,
			args: [this.cliPath, "--acp"],
			env: agentEnv(),
			cwd,
		}).start()
		conn.on("stderr", (chunk) => this.log(`[agent ${conn.pid}] ${String(chunk).trimEnd()}`))
		conn.on("protocolError", (info) => this.log(`[agent] protocol error: ${JSON.stringify(info).slice(0, 300)}`))
		conn.on("notification", (message) => this.#onNotification(message))
		conn.on("request", (request) => this.#onAgentRequest(request))
		conn.on("exit", (info) => this.#onExit(conn, info))
		await conn.request(
			"initialize",
			{ protocolVersion: 1, clientCapabilities: CLIENT_CAPABILITIES, clientInfo: CLIENT_INFO },
			{ timeoutMs: 120000 },
		)
		return conn
	}

	#register(sessionId, cwd, conn, response, openedWith = "new") {
		const session = {
			sessionId,
			cwd,
			conn,
			busy: false,
			configOptions: response?.configOptions ?? [],
			modes: response?.modes ?? null,
			currentModeId: response?.modes?.currentModeId ?? null,
			usage: null,
			title: null,
			pendingPermissions: new Map(),
			createdAt: Date.now(),
			openedWith,
		}
		this.#sessions.set(sessionId, session)
		this.#emitStatus(session)
		this.emit("event", { type: "config", sessionId, configOptions: session.configOptions, modes: session.modes })
		return session
	}

	async createSession(cwd) {
		const conn = await this.#spawn(cwd)
		try {
			const response = await conn.request("session/new", { cwd, mcpServers: [] }, { timeoutMs: 180000 })
			return this.#register(response.sessionId, cwd, conn, response, "new")
		} catch (error) {
			conn.kill()
			throw error
		}
	}

	/**
	 * Attach an agent to an existing session. `session/resume` restores the persisted task
	 * context without streaming the whole history back, which is what makes opening a long
	 * session fast; the UI hydrates from the transcript on disk instead. Agents that do not
	 * implement resume fall back to a replaying `session/load`.
	 */
	async openSession(sessionId, cwd, { replay = false } = {}) {
		const existing = this.#sessions.get(sessionId)
		if (existing?.conn) {
			existing.openedWith = "existing"
			return existing
		}
		const conn = await this.#spawn(cwd)
		const params = { sessionId, cwd, mcpServers: [] }
		if (replay) {
			try {
				const response = await conn.request("session/load", params, { timeoutMs: 180000 })
				return this.#register(sessionId, cwd, conn, response, "load")
			} catch (error) {
				conn.kill()
				throw error
			}
		}
		try {
			const response = await conn.request("session/resume", params, { timeoutMs: 180000 })
			return this.#register(sessionId, cwd, conn, response, "resume")
		} catch (error) {
			this.log(`[manager] session/resume failed for ${sessionId} (${error?.message ?? error}); retrying with session/load`)
			try {
				const response = await conn.request("session/load", params, { timeoutMs: 180000 })
				return this.#register(sessionId, cwd, conn, response, "load")
			} catch (fallbackError) {
				conn.kill()
				throw fallbackError
			}
		}
	}

	async prompt(sessionId, text, parts = []) {
		const session = this.#require(sessionId)
		if (session.busy) throw new Error("This session is already running a turn")
		if (!text?.trim() && !parts.length) throw new Error("Prompt text is required")
		session.busy = true
		this.#emitStatus(session)
		try {
			// Ordered parts keep text and images in the order the user wrote them.
			const prompt = parts.length
				? parts.map((part) => (part.type === "image" ? { type: "image", data: part.data, mimeType: part.mimeType } : { type: "text", text: String(part.text ?? "") }))
				: [{ type: "text", text }]
			const result = await session.conn.request("session/prompt", { sessionId, prompt })
			this.emit("event", { type: "prompt_done", sessionId, stopReason: result?.stopReason ?? null, usage: result?.usage ?? null })
			return result
		} catch (error) {
			this.emit("event", { type: "prompt_error", sessionId, error: error?.message ?? String(error) })
			throw error
		} finally {
			session.busy = false
			this.#emitStatus(session)
		}
	}

	cancel(sessionId) {
		const session = this.#require(sessionId)
		session.conn.notify("session/cancel", { sessionId })
	}

	async setConfig(sessionId, configId, value) {
		const session = this.#require(sessionId)
		const params =
			typeof value === "boolean"
				? { sessionId, configId, type: "boolean", value }
				: { sessionId, configId, value: String(value) }
		const response = await session.conn.request("session/set_config_option", params, { timeoutMs: 60000 })
		if (response?.configOptions) {
			session.configOptions = response.configOptions
			this.emit("event", { type: "config", sessionId, configOptions: session.configOptions, modes: session.modes })
		}
		return session.configOptions
	}

	respondPermission(sessionId, requestId, optionId) {
		const session = this.#require(sessionId)
		const pending = session.pendingPermissions.get(String(requestId))
		if (!pending) throw new Error(`No pending permission request ${requestId}`)
		session.pendingPermissions.delete(String(requestId))
		pending.respond(
			optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } },
		)
		this.emit("event", { type: "permission_resolved", sessionId, requestId: String(requestId) })
	}

	/**
	 * Delete a session. A closed session still owns files in the isolated home, so it is
	 * reopened first and the agent performs its own cleanup.
	 */
	async deleteSession(sessionId, cwd) {
		let session = this.#sessions.get(sessionId)
		if (!session?.conn) {
			if (!cwd) throw new Error(`Session ${sessionId} is not open and has no project path`)
			try {
				session = await this.openSession(sessionId, cwd)
			} catch (error) {
				this.log(`[manager] could not reopen ${sessionId} for deletion: ${error?.message ?? error}`)
				this.#sessions.delete(sessionId)
				this.emit("event", { type: "status", sessionId, running: false, busy: false, deleted: true })
				return
			}
		}
		try {
			await session.conn.request("session/delete", { sessionId }, { timeoutMs: 60000 })
		} catch (error) {
			this.log(`[manager] session/delete failed for ${sessionId}: ${error?.message ?? error}`)
		}
		session.conn.kill()
		this.#sessions.delete(sessionId)
		this.emit("event", { type: "status", sessionId, running: false, busy: false, deleted: true })
	}

	/** Restart processes that are not mid-turn so they pick up changed settings. */
	/** Whether a prompt would be accepted right now, so the HTTP layer can answer 409 instead of dropping it. */
	canPrompt(sessionId) {
		const session = this.#sessions.get(sessionId)
		if (!session?.conn) return { ok: false, reason: "This session is not open" }
		if (session.busy) return { ok: false, reason: "This session is already running a turn" }
		return { ok: true }
	}

	/** Restart one session's agent; the next open respawns it with the current settings. */
	restart(sessionId) {
		const session = this.#sessions.get(sessionId)
		if (!session?.conn) return false
		this.#restarting.add(session.conn)
		session.conn.kill()
		return true
	}

	restartIdle() {
		for (const session of this.#sessions.values()) {
			if (session.busy || !session.conn) continue
			this.#restarting.add(session.conn)
			session.conn.kill()
		}
	}

	shutdown() {
		for (const session of this.#sessions.values()) session.conn?.kill()
	}

	#require(sessionId) {
		const session = this.#sessions.get(sessionId)
		if (!session?.conn) throw new Error(`Session ${sessionId} is not open`)
		return session
	}

	#emitStatus(session) {
		this.emit("event", {
			type: "status",
			sessionId: session.sessionId,
			running: Boolean(session.conn),
			busy: session.busy,
			pid: session.conn?.pid ?? null,
		})
	}

	#onNotification({ method, params }) {
		if (method === "session/update") {
			const { sessionId, update } = params
			const session = this.#sessions.get(sessionId)
			if (session && update) {
				if (update.sessionUpdate === "config_option_update") session.configOptions = update.configOptions ?? session.configOptions
				else if (update.sessionUpdate === "current_mode_update") session.currentModeId = update.currentModeId
				else if (update.sessionUpdate === "session_info_update" && update.title) session.title = update.title
				else if (update.sessionUpdate === "usage_update") session.usage = update
			}
			this.emit("event", { type: "session_update", sessionId, update })
			return
		}
		this.emit("event", { type: "ext", sessionId: params?.sessionId ?? null, method, params })
	}

	#onAgentRequest(request) {
		if (request.method === "session/request_permission") {
			const sessionId = request.params.sessionId
			const session = this.#sessions.get(sessionId)
			if (!session) {
				request.respond({ outcome: { outcome: "cancelled" } })
				return
			}
			const requestId = String(this.#nextPermissionId++)
			session.pendingPermissions.set(requestId, request)
			this.emit("event", {
				type: "permission_request",
				sessionId,
				requestId,
				toolCall: request.params.toolCall ?? null,
				options: request.params.options ?? [],
			})
			return
		}
		request.respondError(-32601, `method not found: ${request.method}`)
	}

	#onExit(conn, info) {
		for (const session of this.#sessions.values()) {
			if (session.conn !== conn) continue
			session.conn = null
			session.busy = false
			for (const pending of session.pendingPermissions.values()) {
				pending.respond({ outcome: { outcome: "cancelled" } })
			}
			session.pendingPermissions.clear()
			this.#emitStatus(session)
			this.emit("event", {
				type: "agent_exit",
				sessionId: session.sessionId,
				code: info?.code ?? null,
				error: info?.error?.message ?? null,
				reason: this.#restarting.delete(conn) ? "restart" : "exit",
			})
		}
	}
}
