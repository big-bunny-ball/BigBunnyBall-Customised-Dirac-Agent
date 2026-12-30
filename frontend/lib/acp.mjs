// Minimal ACP (Agent Client Protocol) client over stdio.
// Wire format: newline-delimited JSON-RPC 2.0 on the child process' stdin/stdout.
// No dependencies: the frontend server must run without an npm install.

import { spawn } from "node:child_process"
import { EventEmitter } from "node:events"

export class AcpConnection extends EventEmitter {
	#child = null
	#nextId = 1
	#pending = new Map()
	#buffer = ""
	#closed = false

	constructor({ command, args = [], env = {}, cwd }) {
		super()
		this.command = command
		this.args = args
		this.env = env
		this.cwd = cwd
	}

	get closed() {
		return this.#closed
	}

	get pid() {
		return this.#child?.pid ?? null
	}

	start() {
		this.#child = spawn(this.command, this.args, {
			cwd: this.cwd,
			env: this.env,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		})
		this.#child.stdout.setEncoding("utf8")
		this.#child.stdout.on("data", (chunk) => this.#onData(chunk))
		this.#child.stderr.setEncoding("utf8")
		this.#child.stderr.on("data", (chunk) => this.emit("stderr", chunk))
		this.#child.on("error", (error) => {
			this.#failAll(error)
			this.emit("exit", { code: null, signal: null, error })
		})
		this.#child.on("exit", (code, signal) => {
			this.#closed = true
			this.#failAll(new Error(`agent process exited (code=${code}, signal=${signal})`))
			this.emit("exit", { code, signal })
		})
		return this
	}

	/** Send a JSON-RPC request and wait for the response. */
	request(method, params = {}, { timeoutMs = 0 } = {}) {
		if (this.#closed) {
			return Promise.reject(new Error(`agent connection is closed (${method})`))
		}
		const id = this.#nextId++
		const payload = { jsonrpc: "2.0", id, method, params }
		return new Promise((resolve, reject) => {
			const entry = { resolve, reject, method }
			if (timeoutMs > 0) {
				entry.timer = setTimeout(() => {
					this.#pending.delete(id)
					reject(new Error(`ACP request timed out after ${timeoutMs}ms: ${method}`))
				}, timeoutMs)
			}
			this.#pending.set(id, entry)
			this.#write(payload)
		})
	}

	/** Send a JSON-RPC notification (no response expected). */
	notify(method, params = {}) {
		if (this.#closed) return
		this.#write({ jsonrpc: "2.0", method, params })
	}

	/** Reply to an agent -> client request. */
	respond(id, result) {
		this.#write({ jsonrpc: "2.0", id, result })
	}

	respondError(id, code, message) {
		this.#write({ jsonrpc: "2.0", id, error: { code, message } })
	}

	kill(signal = "SIGTERM") {
		if (!this.#child || this.#closed) return
		try {
			this.#child.kill(signal)
		} catch {
			// process already gone
		}
	}

	#write(payload) {
		if (!this.#child || this.#closed) return
		try {
			this.#child.stdin.write(`${JSON.stringify(payload)}\n`)
		} catch (error) {
			this.emit("protocolError", { error: `write failed: ${error?.message ?? error}` })
		}
	}

	#onData(chunk) {
		this.#buffer += chunk
		let index = this.#buffer.indexOf("\n")
		while (index !== -1) {
			const line = this.#buffer.slice(0, index).trim()
			this.#buffer = this.#buffer.slice(index + 1)
			if (line) this.#onLine(line)
			index = this.#buffer.indexOf("\n")
		}
	}

	#onLine(line) {
		let message
		try {
			message = JSON.parse(line)
		} catch (error) {
			this.emit("protocolError", { error: `invalid JSON from agent: ${error?.message ?? error}`, line: line.slice(0, 400) })
			return
		}

		// Response to one of our requests.
		if (message.id !== undefined && message.method === undefined) {
			const entry = this.#pending.get(message.id)
			if (!entry) return
			this.#pending.delete(message.id)
			if (entry.timer) clearTimeout(entry.timer)
			if (message.error) {
				const error = new Error(message.error.message ?? "ACP error")
				error.code = message.error.code
				error.data = message.error.data
				error.method = entry.method
				entry.reject(error)
			} else {
				entry.resolve(message.result ?? {})
			}
			return
		}

		// Agent -> client request (needs a reply).
		if (message.method && message.id !== undefined) {
			this.emit("request", {
				id: message.id,
				method: message.method,
				params: message.params ?? {},
				respond: (result) => this.respond(message.id, result),
				respondError: (code, text) => this.respondError(message.id, code, text),
			})
			return
		}

		// Agent -> client notification.
		if (message.method) {
			this.emit("notification", { method: message.method, params: message.params ?? {} })
		}
	}

	#failAll(error) {
		for (const [id, entry] of this.#pending) {
			this.#pending.delete(id)
			if (entry.timer) clearTimeout(entry.timer)
			entry.reject(error)
		}
	}
}
