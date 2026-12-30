// End-to-end smoke test against a running frontend server:
// SSE connect -> create session -> prompt -> auto-approve permissions -> wait for completion -> delete session.
//
// Usage: node frontend/tools/smoke-test.mjs [cwd] [promptText]
// Env: FRONTEND_URL (default http://127.0.0.1:4179), SMOKE_KEEP=1 to keep the session.

import http from "node:http"
const base = process.env.FRONTEND_URL ?? "http://127.0.0.1:4179"
const cwd = process.argv[2] ?? process.cwd()
const text = process.argv[3] ?? "Reply with exactly: SMOKE-OK"

const events = []
const handledPermissions = new Set()

const sse = http.get(`${base}/api/events`, (res) => {
	res.setEncoding("utf8")
	let buffer = ""
	res.on("data", (chunk) => {
		buffer += chunk
		let index = buffer.indexOf("\n\n")
		while (index !== -1) {
			const block = buffer.slice(0, index)
			buffer = buffer.slice(index + 2)
			for (const line of block.split("\n")) {
				if (!line.startsWith("data: ")) continue
				try {
					events.push(JSON.parse(line.slice(6)))
				} catch {
					// ignore malformed frames
				}
			}
			index = buffer.indexOf("\n\n")
		}
	})
})
sse.on("error", (error) => {
	console.error("SSE error:", error.message)
	process.exit(1)
})

async function post(pathname, body) {
	const response = await fetch(base + pathname, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body ?? {}),
	})
	const json = await response.json().catch(() => ({}))
	if (!response.ok) throw new Error(`${pathname}: ${json.error ?? response.statusText}`)
	return json
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

await sleep(500)
const session = await post("/api/sessions", { projectPath: cwd })
console.log("session:", session.sessionId)
console.log("config:", session.configOptions.map((option) => `${option.id}=${option.currentValue}`).join(", "))

await post(`/api/sessions/${session.sessionId}/prompt`, { text })

const deadline = Date.now() + 120000
let finished = false
while (Date.now() < deadline) {
	for (const event of events) {
		if (event.type !== "permission_request" || handledPermissions.has(event.requestId)) continue
		handledPermissions.add(event.requestId)
		const option = event.options.find((o) => o.kind === "allow_always") ?? event.options.find((o) => o.kind === "allow_once") ?? event.options[0]
		console.log(`permission ${event.requestId}: ${event.toolCall?.title ?? event.toolCall?.name ?? "tool"} -> ${option?.name ?? "cancel"}`)
		await post(`/api/sessions/${session.sessionId}/permission`, { requestId: event.requestId, optionId: option?.optionId ?? null })
	}
	if (events.some((event) => event.type === "prompt_done" || event.type === "prompt_error")) {
		finished = true
		break
	}
	await sleep(300)
}

const counts = {}
for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
console.log("events:", JSON.stringify(counts))

const updateKinds = {}
	for (const event of events) {
		if (event.type !== "session_update") continue
		const kind = event.update?.sessionUpdate
		updateKinds[kind] = (updateKinds[kind] ?? 0) + 1
	}
console.log("update kinds:", JSON.stringify(updateKinds))

const assistantText = events
	.filter((event) => event.type === "session_update" && event.update?.sessionUpdate === "agent_message_chunk")
	.map((event) => event.update.content?.text ?? "")
	.join("")
console.log("assistant text:", JSON.stringify(assistantText.slice(0, 400)))
console.log("finished:", finished)

if (process.env.SMOKE_KEEP !== "1") {
	await fetch(`${base}/api/sessions/${session.sessionId}`, { method: "DELETE" })
	console.log("session deleted")
}
sse.destroy()
process.exit(finished ? 0 : 1)
