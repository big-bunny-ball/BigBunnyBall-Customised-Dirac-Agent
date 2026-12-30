// Chat pane: message model built from ACP session updates, rendering, composer and permissions.

import { api } from "./api.js"
import { $, el, formatTokens, renderMarkdown, toast } from "./util.js"

const TURN_DIVIDER_LABEL = "Task completed"

function textOf(content) {
	if (!content) return ""
	if (typeof content === "string") return content
	if (Array.isArray(content)) return content.map(textOf).join("")
	if (content.type === "text") return content.text ?? ""
	return ""
}

function cleanUserText(text) {
	return String(text ?? "")
		.replace(/<environment_details>[\s\S]*?<\/environment_details>/g, "")
		.replace(/<\/?task>/g, "")
		.trim()
}

function toolContentText(content) {
	if (!Array.isArray(content)) return ""
	const parts = []
	for (const block of content) {
		if (!block) continue
		if (block.type === "content") {
			const inner = block.content
			if (inner?.type === "text") parts.push(inner.text ?? "")
			else if (typeof inner === "string") parts.push(inner)
		} else if (block.type === "diff") {
			parts.push(`--- ${block.path}\n+++ ${block.path}\n${String(block.newText ?? "").slice(0, 4000)}`)
		} else if (block.type === "terminal") {
			parts.push(`[terminal ${block.terminalId}]`)
		}
	}
	return parts.join("\n")
}

function toolBodyText(item) {
	const parts = []
	const input = item.rawInput
	if (input && typeof input === "object") {
		if (Array.isArray(input.commands)) parts.push(input.commands.join("\n"))
		else if (typeof input.text === "string") parts.push(input.text)
		else parts.push(JSON.stringify(input, null, 2))
	} else if (typeof input === "string") {
		parts.push(input)
	}
	const contentText = toolContentText(item.content)
	if (contentText) parts.push(contentText)
	if (item.rawOutput !== undefined && item.rawOutput !== null) {
		const output = typeof item.rawOutput === "string" ? item.rawOutput : JSON.stringify(item.rawOutput, null, 2)
		if (output && output !== contentText) parts.push(output)
	}
	return parts.join("\n\n").trim()
}

export function initChat(app) {
	const messagesEl = $("#messages")
	const headEl = $("#chat-head")
	const form = $("#composer")
	const textarea = $("#prompt")
	const modeSelect = $("#mode-select")
	const modelSelect = $("#model-select")
	const autoApprove = $("#auto-approve")
	const yolo = $("#yolo")
	const sendBtn = $("#send-btn")
	const stopBtn = $("#stop-btn")
	const usageEl = $("#usage")

	const items = []
	const nodes = new Map()
	let nextId = 1
	let planItem = null
	let lastUpdateAt = 0

	function scrollToEnd(force = false) {
		const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140
		if (force || nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight
	}

	function clear() {
		items.length = 0
		nodes.clear()
		planItem = null
		messagesEl.innerHTML = ""
	}

	function showEmpty(text) {
		messagesEl.innerHTML = ""
		messagesEl.append(el("div", { class: "empty" }, text))
	}

	function render(item) {
		switch (item.kind) {
			case "user":
				return el("div", { class: "msg user" }, el("div", { class: "bubble" }, item.text))
			case "assistant":
				return el("div", { class: "msg assistant" }, el("div", { class: "body", html: renderMarkdown(item.text) }))
			case "thinking": {
				const details = el(
					"details",
					{ class: "msg thinking" },
					el("summary", {}, "Thinking"),
					el("div", { class: "text" }, item.text),
				)
				if (item.open) details.open = true
				return details
			}
			case "tool": {
				const bodyText = toolBodyText(item)
				const node = el(
					"div",
					{ class: "msg tool" },
					el(
						"div",
						{ class: "tool-head" },
						el("span", { class: `dot ${item.status ?? ""}` }),
						el("span", { class: "name" }, item.name || "tool"),
						el("span", { class: "title" }, item.title ?? ""),
					),
					el("div", { class: `tool-body ${item.expanded ? "" : "collapsed"}` }, bodyText),
				)
				if (bodyText.length > 700) {
					node.append(
						el(
							"div",
							{
								class: "tool-toggle",
								onclick: () => {
									item.expanded = !item.expanded
									update(item)
								},
							},
							item.expanded ? "Show less" : "Show more",
						),
					)
				}
				return node
			}
			case "permission": {
				const actions = el("div", { class: "actions" })
				if (!item.resolved) {
					for (const option of item.options) {
						actions.append(
							el(
								"button",
								{
									class: `btn ${String(option.kind ?? "").startsWith("reject") ? "danger" : ""}`,
									onclick: () => resolvePermission(item, option.optionId),
								},
								option.name ?? option.optionId,
							),
						)
					}
				}
				return el(
					"div",
					{ class: `msg permission ${item.resolved ? "resolved" : ""}` },
					el("div", { class: "prompt" }, item.resolved ? `${item.title} — ${item.outcome}` : item.title),
					actions,
				)
			}
			case "divider":
				return el("div", { class: "divider" }, item.text)
			case "notice": {
				const node = el("div", { class: `msg notice ${item.error ? "error" : ""}` }, item.text)
				if (item.action) {
					node.append(" ", el("button", { class: "btn ghost", onclick: item.action }, item.actionLabel ?? "Retry"))
				}
				return node
			}
			case "plan": {
				const entries = item.entries.map((entry) =>
					el(
						"div",
						{ class: "plan-entry" },
						el("span", { class: "status" }, entry.status === "completed" ? "✓" : entry.status === "in_progress" ? "•" : "◦"),
						el("span", {}, entry.content ?? ""),
					),
				)
				return el("div", { class: "msg plan" }, el("h5", {}, "Plan"), ...entries)
			}
			default:
				return el("div", { class: "msg notice" }, JSON.stringify(item))
		}
	}

	function add(item) {
		item.id = item.id ?? `m${nextId++}`
		items.push(item)
		const node = render(item)
		nodes.set(item.id, node)
		if (messagesEl.querySelector(".empty")) messagesEl.innerHTML = ""
		messagesEl.append(node)
		scrollToEnd(item.kind === "user")
		return item
	}

	function update(item) {
		const node = nodes.get(item.id)
		if (!node) return add(item)
		const fresh = render(item)
		node.replaceWith(fresh)
		nodes.set(item.id, fresh)
		scrollToEnd()
	}

	function lastItem() {
		return items.at(-1) ?? null
	}

	/** Close the finished turn with a divider, unless there is nothing to close. */
	function addTurnDivider() {
		const last = lastItem()
		if (!last || last.kind === "divider" || last.kind === "user") return
		add({ kind: "divider", text: TURN_DIVIDER_LABEL })
	}

	/** Close a replayed session's last turn once its update stream has gone quiet. */
	function flushTurnDivider() {
		if (Date.now() - lastUpdateAt < 200) return
		addTurnDivider()
	}

	function appendUser(rawText) {
		const text = cleanUserText(rawText)
		if (!text) return
		const last = lastItem()
		if (last?.kind === "user" && last.text === text) return
		addTurnDivider()
		add({ kind: "user", text })
	}

	function appendStream(kind, text) {
		if (!text) return
		const last = lastItem()
		if (last?.kind === kind) {
			last.text += text
			update(last)
			return
		}
		add({ kind, text })
	}

	function upsertTool(update) {
		const existing = items.find((item) => item.kind === "tool" && item.toolCallId === update.toolCallId)
		const name = update.name ?? existing?.name ?? "tool"
		// The respond tool is an internal turn marker: its text arrives as an assistant
		// message and turn boundaries are drawn by addTurnDivider().
		if (name === "respond") return
		const item = existing ?? { kind: "tool", toolCallId: update.toolCallId, name, title: "", status: "pending", content: [] }
		if (update.name !== undefined) item.name = update.name
		if (update.title !== undefined) item.title = update.title
		if (update.status !== undefined) item.status = update.status
		if (update.content !== undefined) item.content = update.content
		if (update.rawInput !== undefined) item.rawInput = update.rawInput
		if (update.rawOutput !== undefined) item.rawOutput = update.rawOutput
		if (existing) update(item)
		else add(item)
	}

	function setPlan(entries) {
		if (!entries.length) return
		if (planItem) {
			planItem.entries = entries
			update(planItem)
			return
		}
		planItem = add({ kind: "plan", entries })
	}

	async function resolvePermission(item, optionId) {
		const sessionId = app.state.activeSessionId
		try {
			await api.post(`/api/sessions/${sessionId}/permission`, { requestId: item.requestId, optionId })
			item.resolved = true
			item.outcome = item.options.find((option) => option.optionId === optionId)?.name ?? "allowed"
			update(item)
		} catch (error) {
			toast(error.message, "error")
		}
	}

	function setConfigOptions(options) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.configOptions = options ?? []
		const byId = new Map(runtime.configOptions.map((option) => [option.id, option]))

		const fill = (select, option) => {
			if (!option || option.type !== "select") {
				select.hidden = true
				return
			}
			select.hidden = false
			select.innerHTML = ""
			for (const choice of option.options ?? []) {
				select.append(el("option", { value: choice.value }, choice.name ?? choice.value))
			}
			select.value = String(option.currentValue ?? "")
		}
		fill(modeSelect, byId.get("mode"))
		fill(modelSelect, byId.get("model"))

		const auto = byId.get("auto_approve")
		const yoloOption = byId.get("yolo")
		autoApprove.parentElement.hidden = !auto
		yolo.parentElement.hidden = !yoloOption
		if (auto) autoApprove.checked = Boolean(auto.currentValue)
		if (yoloOption) yolo.checked = Boolean(yoloOption.currentValue)
	}

	function setMode(modeId) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.currentModeId = modeId
		const option = (runtime.configOptions ?? []).find((entry) => entry.id === "mode")
		if (option) option.currentValue = modeId
		if (!modeSelect.hidden) modeSelect.value = modeId
	}

	function setUsage(usage) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.usage = usage
		usageEl.textContent = usage?.used ? `${formatTokens(usage.used)} / ${formatTokens(usage.size)} ctx` : ""
	}

	function setBusy(busy) {
		sendBtn.disabled = busy
		stopBtn.hidden = !busy
	}

	function renderHead(session) {
		headEl.innerHTML = ""
		if (!session) {
			headEl.append(el("div", { class: "title" }, "No session selected"))
			return
		}
		headEl.append(el("div", { class: "title" }, session.title))
		if (session.readOnly) headEl.append(el("span", { class: "badge zed" }, "Zed · read-only"))
		if (session.archived) headEl.append(el("span", { class: "badge archived" }, "archived"))
		if (session.projectPath) headEl.append(el("div", { class: "path" }, session.projectPath))
	}

	function setSession(session) {
		renderHead(session)
		clear()
		const readOnly = !session || session.readOnly
		textarea.disabled = readOnly
		sendBtn.disabled = readOnly
		sendBtn.hidden = readOnly
		textarea.placeholder = readOnly
			? "This Zed session is read-only. Create a session in this project to continue."
			: "Ask Dirac…  (Enter to send, Shift+Enter for a new line)"
		modeSelect.hidden = true
		modelSelect.hidden = true
		autoApprove.parentElement.hidden = true
		yolo.parentElement.hidden = true
		usageEl.textContent = ""
		setBusy(false)
		if (!session) showEmpty("Select a session on the left, or create one.")
	}

	async function loadTranscript(session) {
		const { messages } = await api.get(`/api/sessions/${encodeURIComponent(session.sessionId)}/transcript?source=zed`)
		clear()
		for (const message of messages) {
			for (const part of message.parts) {
				if (part.type === "text") {
					const text = message.role === "user" ? cleanUserText(part.text) : part.text
					if (text) {
						if (message.role === "user") appendUser(text)
						else add({ kind: "assistant", text })
					}
				} else if (part.type === "thinking") {
					add({ kind: "thinking", text: part.text })
				} else if (part.type === "tool_use") {
					if (part.name === "respond") {
						// Zed keeps the visible answer inside the respond call, not in a text part.
						const text = String(part.input?.text ?? "").trim()
						const last = lastItem()
						if (text && !(last?.kind === "assistant" && last.text === text)) add({ kind: "assistant", text })
						continue
					}
					add({ kind: "tool", toolCallId: `t${nextId}`, name: part.name, title: "", status: "completed", content: [], rawInput: part.input })
				} else if (part.type === "tool_result") {
					const last = lastItem()
					if (last?.kind === "tool") {
						last.rawOutput = part.text
						update(last)
					}
				}
			}
		}
		if (!items.length) showEmpty("No messages in this session's current history.")
		addTurnDivider()
		scrollToEnd(true)
	}

	function handleUpdate(sessionId, update) {
		if (sessionId !== app.state.activeSessionId || !update) return
		lastUpdateAt = Date.now()
		switch (update.sessionUpdate) {
			case "user_message_chunk":
				appendUser(textOf(update.content))
				break
			case "agent_message_chunk":
				appendStream("assistant", textOf(update.content))
				break
			case "agent_thought_chunk":
				appendStream("thinking", textOf(update.content))
				break
			case "tool_call":
			case "tool_call_update":
				upsertTool(update)
				break
			case "plan":
				setPlan(update.entries ?? [])
				break
			case "available_commands_update":
				app.state.commands = update.availableCommands ?? []
				break
			case "current_mode_update":
				setMode(update.currentModeId)
				break
			case "config_option_update":
				setConfigOptions(update.configOptions ?? [])
				break
			case "session_info_update":
				if (update.title) app.updateSessionTitle(sessionId, update.title)
				break
			case "usage_update":
				setUsage(update)
				break
			default:
				break
		}
	}

	function handlePermissionRequest(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		const toolCall = event.toolCall ?? {}
		add({
			kind: "permission",
			requestId: event.requestId,
			title: `Allow ${toolCall.title || toolCall.name || "tool"}?`,
			options: event.options ?? [],
			resolved: false,
		})
	}

	function handlePermissionResolved(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		const item = items.find((entry) => entry.kind === "permission" && entry.requestId === event.requestId)
		if (!item) return
		item.resolved = true
		item.outcome = item.outcome ?? "resolved"
		update(item)
	}

	function handlePromptDone(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		if (event.stopReason === "cancelled") add({ kind: "notice", text: "Turn cancelled." })
		else addTurnDivider()
	}

	function handlePromptError(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		add({ kind: "notice", error: true, text: `Turn failed: ${event.error}` })
	}

	function handleAgentExit(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		add({
			kind: "notice",
			text: "The agent process stopped.",
			actionLabel: "Reopen",
			action: () => app.reopenActiveSession(),
		})
	}

	async function send() {
		const text = textarea.value.trim()
		const sessionId = app.state.activeSessionId
		if (!text || !sessionId) return
		const session = app.state.sessions.find((entry) => entry.sessionId === sessionId)
		if (!session || session.readOnly) {
			toast("This session is read-only.", "error")
			return
		}
		try {
			await app.ensureSessionOpen(session)
			appendUser(text)
			textarea.value = ""
			await api.post(`/api/sessions/${encodeURIComponent(sessionId)}/prompt`, { text })
		} catch (error) {
			toast(error.message, "error")
		}
	}

	async function setConfig(configId, value) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		try {
			const result = await api.post(`/api/sessions/${encodeURIComponent(sessionId)}/config`, { configId, value })
			if (result?.configOptions) setConfigOptions(result.configOptions)
		} catch (error) {
			toast(error.message, "error")
		}
	}

	form.addEventListener("submit", (event) => {
		event.preventDefault()
		send()
	})
	textarea.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault()
			send()
		}
	})
	modeSelect.addEventListener("change", () => setConfig("mode", modeSelect.value))
	modelSelect.addEventListener("change", () => setConfig("model", modelSelect.value))
	autoApprove.addEventListener("change", () => setConfig("auto_approve", autoApprove.checked))
	yolo.addEventListener("change", () => setConfig("yolo", yolo.checked))
	stopBtn.addEventListener("click", async () => {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		try {
			await api.post(`/api/sessions/${encodeURIComponent(sessionId)}/cancel`)
		} catch (error) {
			toast(error.message, "error")
		}
	})

	app.chat = {
		add,
		clear,
		handleAgentExit,
		handlePermissionRequest,
		handlePermissionResolved,
		handlePromptDone,
		handlePromptError,
		handleUpdate,
		loadTranscript,
		renderHead,
		setBusy,
		setConfigOptions,
		setMode,
		setSession,
		setUsage,
		flushTurnDivider,
	}
}
