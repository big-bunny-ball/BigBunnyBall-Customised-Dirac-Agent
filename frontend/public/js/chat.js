// Chat pane: transcript model, windowed rendering, streamed reveal, tool cards, composer.

import { api } from "./api.js"
import { $, el, escapeHtml, formatTokens, openModal, toast } from "./util.js"
import { fileIcon, icon, loadFileIcons, setIcon } from "./icons.js"
import { renderMarkdown } from "./markdown.js"
import { createRevealQueue } from "./typewriter.js"
import { buildToolBody, describeTool, toolBodyIsLong, toolIconName, toolMeta, toolTitle } from "./tools.js"
import { initMention } from "./mention.js"
import { emptyArt } from "./icons.js"

const TURN_DIVIDER_LABEL = "Task completed"
const WINDOW = 80
const LOADED_WINDOW = 600
const BAR_OPTIONS = new Set(["reasoning_effort", "model", "yolo"])
const RING = 94.25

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
		// The harness wraps a message sent mid-turn in these tags; show what was typed.
		.replace(/<feedback>\s*([\s\S]*?)\s*<\/feedback>/g, "$1")
		.replace(/<\/?user_message>/g, "")
		.trim()
}

const IMAGE_TOKEN = "🖼 Image"
const IMAGE_TOKEN_PATTERN = new RegExp(`${IMAGE_TOKEN} (\\d+)`, "g")

function imageToken(id) {
	return `${IMAGE_TOKEN} ${id}`
}

export function initChat(app) {
	const messagesEl = $("#messages")
	const headEl = $("#chat-head")
	const form = $("#composer")
	const textarea = $("#prompt")
	const highlightEl = $("#prompt-highlight")
	const expandBtn = $("#expand-input")
	const effortSelect = $("#effort-select")
	const modelSelect = $("#model-select")
	const yolo = $("#yolo")
	const yoloToggle = $("#yolo-toggle")
	const sendBtn = $("#send-btn")
	const stopBtn = $("#stop-btn")
	const attachBtn = $("#attach-btn")
	const attachPopover = $("#attach-popover")
	const optionsBtn = $("#options-btn")
	const optionsPopover = $("#options-popover")
	const optionsBody = $("#options-body")
	const ctxMeter = $("#ctx-meter")
	const ctxFill = $("#ctx-fill")
	const ctxLabel = $("#ctx-label")
	const queueEl = $("#queue")
	const jumpBtn = $("#jump-bottom")
	const mention = initMention({ app, textarea, popover: $("#mention-popover") })

	const items = []
	const nodes = new Map()
	const toolIndex = new Map()
	const reveal = createRevealQueue()
	let nextId = 1
	let renderStart = 0
	let keepLoaded = false
	let busy = false
	let flushing = false
	let queueCollapsed = false
	let turnDecision = null
	let turnStartedAt = 0
	let lastUserItemId = null
	const turnInfo = new Map()
	const attachments = []
	const WRITING_TOOLS = new Set(["write_to_file", "edit_file", "edit_ast"])
	const TREE_TOOLS = new Set(["write_to_file", "edit_file", "edit_ast", "delete_file", "execute_command"])
	const FILE_TOOLS = new Set(["read_file", "write_to_file", "edit_file", "edit_ast", "delete_file"])
	const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i
	// File banners use the file tree's themed icons, so the set has to be loaded before they render.
	loadFileIcons().then(() => {
		for (const item of items) if (item.kind === "tool") update(item)
	})
	const queues = new Map()
	let planItem = null
	let lastUpdateAt = 0
	let scrollFrame = 0
	let deferMount = false
	let forceScroll = false
	let currentSessionId = null

	setIcon(attachBtn, "paperclip")
	setIcon(optionsBtn, "sliders")
	setIcon(expandBtn, "expand")
	setIcon(jumpBtn, "chevronDown")
	expandBtn.addEventListener("click", () => {
		const expanded = form.classList.toggle("expanded")
		setIcon(expandBtn, expanded ? "collapse" : "expand")
		expandBtn.title = expanded ? "Collapse the prompt" : "Expand the prompt"
		autoGrow()
		textarea.focus()
	})

	// ------------------------------------------------------------ scrolling
	let stick = true
	let lastTop = -1
	let scrollTimer = 0
	function scrollToEnd(force = false) {
		forceScroll = forceScroll || force
		if (scrollFrame) return
		const run = () => {
			if (!scrollFrame) return
			scrollFrame = 0
			clearTimeout(scrollTimer)
			// Follow the bottom until the reader scrolls away from it, then leave the view alone.
			if (forceScroll || stick) {
				messagesEl.scrollTop = messagesEl.scrollHeight
				lastTop = messagesEl.scrollTop
			}
			forceScroll = false
			if (jumpBtn) {
				const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight
				jumpBtn.hidden = distance < 200
			}
		}
		scrollFrame = requestAnimationFrame(run)
		// A background or occluded window may not run frames, so fall back to a timer.
		scrollTimer = setTimeout(run, 120)
	}

	// ------------------------------------------------------------ jump to latest
	if (jumpBtn) {
		messagesEl.addEventListener("scroll", () => {
			const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight
			// Only a scroll the reader made may break the follow; our own scrolls and the browser's
			// anchoring must not.
			if (Math.abs(messagesEl.scrollTop - lastTop) > 4) {
				if (distance > 120) stick = false
				else if (distance < 40) stick = true
				lastTop = messagesEl.scrollTop
			}
			jumpBtn.hidden = distance < 200
		})
		jumpBtn.addEventListener("click", () => {
			stick = true
			messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: "smooth" })
			jumpBtn.hidden = true
		})
	}

	// ------------------------------------------------------------ rendering
	function render(item) {
		switch (item.kind) {
			case "user":
				return el(
					"div",
					{ class: "msg user" },
					el(
						"div",
						{ class: `bubble ${item.text.length > 100 || item.text.includes("\n") ? "long" : ""}` },
						el("span", { class: "role-tag" }, "You"),
						el(
							"div",
							{ class: "text" },
							...(item.parts
								? item.parts.map((part) =>
										part.type === "image"
											? el(
													"span",
													{ class: "attach-chip inline", tabindex: "0", title: part.name ?? "Image" },
													icon("image"),
													el("span", { class: "attach-name" }, "Image"),
													el("img", { class: "attach-preview", src: `data:${part.mimeType};base64,${part.data}`, alt: "" }),
												)
											: part.text,
									)
								: [item.text]),
						),
					),
					el(
						"div",
						{ class: "msg-foot" },
						el("button", { type: "button", class: "msg-btn", title: "Copy prompt", "aria-label": "Copy prompt", onclick: (event) => copyPrompt(item, event.currentTarget) }, icon("copy")),
					),
				)
			case "assistant": {
				const html = renderMarkdown(item.shown ?? item.text, { streaming: item.streaming })
				const index = items.indexOf(item)
				let userItem = null
				for (let i = index - 1; i >= 0; i--) {
					if (items[i].kind === "user") {
						userItem = items[i]
						break
					}
				}
				const info = userItem ? turnInfo.get(userItem.id) : null
				const isLatest = !items.slice(index + 1).some((entry) => entry.kind === "assistant")
				const foot = el("div", { class: "msg-foot" })
				if (info?.ms) foot.append(el("span", { class: "msg-time" }, formatDuration(info.ms)))
				foot.append(
					el(
						"button",
						{ type: "button", class: "msg-btn", title: "Copy response", "aria-label": "Copy response", onclick: (event) => copyResponse(item, event.currentTarget) },
						icon("copy"),
					),
					el(
						"button",
						{
							type: "button",
							class: "msg-btn",
							title: "Scroll to user message",
							"aria-label": "Scroll to user message",
							onclick: () => scrollToItem(userItem),
						},
						icon("user"),
					),
				)
				if (isLatest) {
					foot.append(
						el(
							"button",
							{
								type: "button",
								class: "msg-btn",
								title: "Scroll to top",
								"aria-label": "Scroll to top",
								onclick: () => messagesEl.scrollTo({ top: 0, behavior: "smooth" }),
							},
							icon("chevronUp"),
						),
					)
				}
				return el(
					"div",
					{ class: "msg assistant" },
					el("div", { class: "avatar" }, icon("bolt")),
					el(
						"div",
						{ class: "body" },
						el("span", { class: "role-tag" }, "Dirac"),
						el("div", { class: "md", html: item.streaming ? `${html}<span class="caret"></span>` : html }),
						foot,
					),
				)
			}
			case "thinking": {
				const details = el(
					"details",
					{ class: "msg thinking" },
					el("summary", {}, icon("chevronRight", "chev"), icon("sparkle"), el("span", {}, "Thinking")),
					el("div", { class: "text" }, item.shown ?? item.text),
				)
				details.open = item.open === true
				details.addEventListener("toggle", () => {
					if (details.open === item.open) return
					item.open = details.open
					item.userToggled = true
				})
				return details
			}
			case "tool": {
				const target = toolPath(item)
				const info = describeTool(item, target)
				const status = item.status ?? "pending"
				const isRun = info.kind === "run"
				const details = el("details", { class: `msg ${isRun ? "run-card" : "tool-row"}`, dataset: { kind: info.kind, status } })
				const body = el("div", { class: isRun ? "run-body" : `tool-row-body ${item.expanded ? "" : "collapsed"}` }, buildToolBody(item))
				if (toolBodyIsLong(item)) {
					const more = el("button", { class: "tool-more", type: "button" }, item.expanded ? "Show less" : "Show more")
					more.addEventListener("click", () => {
						item.expanded = !item.expanded
						body.classList.toggle("collapsed", !item.expanded)
						more.textContent = item.expanded ? "Show less" : "Show more"
					})
					body.append(more)
				}
				if (isRun) {
					const state = status === "completed" ? "Executed:" : status === "failed" ? "Failed:" : "Running:"
					details.append(
						el("summary", {}, el("span", { class: "run-label" }, "Run Command"), el("div", { class: "run-line" }, el("span", { class: `run-state ${status === "failed" ? "failed" : status === "completed" ? "" : "running"}` }, `${state} `), el("span", {}, info.text))),
						body,
					)
				} else {
					const flag = status === "failed" ? el("span", { class: "tool-flag", title: "Failed" }, icon("close")) : null
					const fileName = target ? target.split(/[\\/]/).pop() : ""
					const bannerIcon = fileName && IMAGE_NAME.test(fileName)
						? icon("image")
						: fileName && FILE_TOOLS.has(item.name ?? "")
							? fileIcon(fileName, { className: "tree-icon" })
							: (item.name ?? "").startsWith("mcp_")
								? icon("hammer")
								: icon(info.icon)
					// The chevron unfolds the card; the rest of the banner opens the file in the preview.
					const chevron = icon("chevronRight", "chev")
					chevron.addEventListener("click", (event) => {
						event.preventDefault()
						event.stopPropagation()
						details.open = !details.open
					})
					const summary = el(
						"summary",
						{},
						el("span", { class: "tool-ico" }, bannerIcon),
						el("span", { class: "tool-text" }, info.text),
						el("span", { class: "tool-meta" }, toolMeta(item)),
						flag,
						chevron,
					)
					// The path can arrive after the card is mounted (a live call starts with no title), so the
					// handler is always attached and resolves the path on click.
					summary.addEventListener("click", (event) => {
						const path = toolPath(item)
						if (!path) return
						event.preventDefault()
						app.panels?.openFile?.(absolutePath(path))
					})
					details.append(summary, body)
				}
				details.open = item.open === true
				details.addEventListener("toggle", () => {
					if (details.open === item.open) return
					item.open = details.open
					item.userToggled = true
				})
				return details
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
					const allowOption = item.options.find((option) => String(option.kind ?? "").startsWith("allow"))
					const rejectOption = item.options.find((option) => String(option.kind ?? "").startsWith("reject"))
					if (allowOption) {
						actions.append(
							el(
								"button",
								{
									class: "btn small",
									title: "Approve every request for the rest of this turn",
									onclick: () => {
										turnDecision = "allow"
										resolvePermission(item, allowOption.optionId)
									},
								},
								"Allow all this turn",
							),
						)
					}
					if (rejectOption) {
						actions.append(
							el(
								"button",
								{
									class: "btn small danger",
									title: "Reject every request for the rest of this turn",
									onclick: () => {
										turnDecision = "reject"
										resolvePermission(item, rejectOption.optionId)
									},
								},
								"Reject all this turn",
							),
						)
					}
				}
				const detail = item.toolCall
					? el(
							"div",
							{ class: "permission-detail" },
							buildToolBody({
								name: item.toolCall.name,
								rawInput: item.toolCall.rawInput,
								content: item.toolCall.content,
								status: "pending",
							}),
						)
					: null
				return el(
					"div",
					{ class: `msg permission ${item.resolved ? "resolved" : ""}` },
					el("div", { class: "title" }, item.resolved ? `${item.title} — ${item.outcome}` : item.title),
					detail,
					actions,
				)
			}
			case "plan": {
				const entries = item.entries.map((entry) =>
					el(
						"div",
						{ class: "plan-entry", dataset: { status: entry.status ?? "pending" } },
						el("span", { class: "status" }, icon(entry.status === "completed" ? "check" : entry.status === "in_progress" ? "dot" : "circle")),
						el("span", { class: "content" }, entry.content ?? ""),
					),
				)
				return el("div", { class: "msg plan" }, el("div", { class: "plan-head" }, icon("target"), "Plan"), ...entries)
			}
			case "divider":
				return el("div", { class: "divider" }, el("span", { class: "divider-label" }, item.text))
			case "notice": {
				const node = el("div", { class: `msg notice ${item.error ? "error" : ""}` }, icon(item.error ? "alert" : "info"), el("span", {}, item.text))
				if (item.action) {
					node.append(el("button", { class: "btn ghost", onclick: item.action }, item.actionLabel ?? "Retry"))
				}
				return node
			}
			default:
				return el("div", { class: "msg notice" }, JSON.stringify(item))
		}
	}

	function mount(item) {
		const node = render(item)
		nodes.set(item.id, node)
		messagesEl.append(node)
	}

	function update(item) {
		const node = nodes.get(item.id)
		if (!node) return
		// A live stream can update many times a second. Coalesce those updates so the node is
		// not rebuilt, and the view does not flash, on every chunk.
		if (item.streaming || item.status === "in_progress" || item.status === "pending") {
			const now = performance.now()
			if (!item.force && now - (item.renderedAt ?? 0) < 90) {
				clearTimeout(item.updateTimer)
				item.updateTimer = setTimeout(() => {
					item.force = true
					update(item)
				}, 100)
				return
			}
			item.renderedAt = now
			item.force = false
		}
		if (item.kind === "assistant") {
			const body = node.querySelector(".md")
			if (body) {
				const html = renderMarkdown(item.shown ?? item.text, { streaming: item.streaming })
				body.innerHTML = item.streaming ? `${html}<span class="caret"></span>` : html
				scrollToEnd()
				return
			}
		}
		if (item.kind === "thinking") {
			const text = node.querySelector(".text")
			if (text) {
				text.textContent = item.shown ?? item.text
				// An expanded block grows under the reader's eyes; scrolling to the end on every
				// chunk would make the whole transcript jump.
				if (node.tagName !== "DETAILS" || !node.open) scrollToEnd()
				return
			}
		}
		const fresh = render(item)
		if (item.kind === "tool" && node.tagName === "DETAILS") {
			// Update the card in place: replacing the whole node would reset its open state and flash.
			const body = node.querySelector(".tool-row-body, .run-body")
			const freshBody = fresh.querySelector(".tool-row-body, .run-body")
			if (body && freshBody) body.replaceWith(freshBody)
			const summary = node.querySelector("summary")
			const freshSummary = fresh.querySelector("summary")
			if (summary && freshSummary) {
				const iconBox = summary.querySelector(".tool-ico")
				const freshIconBox = freshSummary.querySelector(".tool-ico")
				if (iconBox && freshIconBox) iconBox.replaceChildren(...freshIconBox.childNodes)
				const text = summary.querySelector(".tool-text, .run-line")
				const freshText = freshSummary.querySelector(".tool-text, .run-line")
				if (text && freshText) text.replaceChildren(...freshText.childNodes)
				const meta = summary.querySelector(".tool-meta")
				const freshMeta = freshSummary.querySelector(".tool-meta")
				if (meta && freshMeta) meta.textContent = freshMeta.textContent
			}
			node.dataset.status = fresh.dataset.status
			scrollToEnd()
			return
		}
		node.replaceWith(fresh)
		nodes.set(item.id, fresh)
		scrollToEnd()
	}

	function ensureEarlier() {
		let button = messagesEl.querySelector(".earlier")
		if (renderStart <= 0) {
			button?.remove()
			return
		}
		if (!button) {
			button = el("button", { class: "earlier", type: "button", onclick: showEarlier })
			messagesEl.prepend(button)
		}
		button.textContent = `Show earlier messages (${renderStart} hidden)`
	}

	function prune() {
		const rendered = items.length - renderStart
		const limit = keepLoaded ? LOADED_WINDOW : WINDOW
		if (rendered <= limit) return
		const removeCount = rendered - limit
		for (let index = renderStart; index < renderStart + removeCount; index++) {
			nodes.get(items[index].id)?.remove()
			nodes.delete(items[index].id)
		}
		renderStart += removeCount
		ensureEarlier()
	}

	function showEarlier() {
		const from = Math.max(0, renderStart - WINDOW)
		const before = messagesEl.scrollHeight
		const fragment = document.createDocumentFragment()
		for (let index = from; index < renderStart; index++) {
			const node = render(items[index])
			nodes.set(items[index].id, node)
			fragment.append(node)
		}
		// Keep the control at the very top, so scrolling up always finds it.
		const button = messagesEl.querySelector(".earlier")
		messagesEl.insertBefore(fragment, button?.nextSibling ?? messagesEl.firstChild)
		renderStart = from
		keepLoaded = true
		ensureEarlier()
		messagesEl.scrollTop += messagesEl.scrollHeight - before
	}

	// ------------------------------------------------------------ model
	function push(item) {
		item.id ??= `m${nextId++}`
		items.push(item)
		if (item.toolCallId) toolIndex.set(item.toolCallId, item)
		return item
	}

	function add(item) {
		push(item)
		if (deferMount) return item
		if (messagesEl.querySelector(".empty")) messagesEl.replaceChildren()
		mount(item)
		prune()
		scrollToEnd(item.kind === "user")
		return item
	}

	function lastItem() {
		return items.at(-1) ?? null
	}

	function clear() {
		items.length = 0
		nodes.clear()
		toolIndex.clear()
		reveal.clear()
		planItem = null
		renderStart = 0
		keepLoaded = false
		messagesEl.replaceChildren()
		deferMount = false
	}

	function hasContent() {
		return items.length > 0
	}

	function showEmpty(text) {
		messagesEl.replaceChildren(el("div", { class: "empty" }, emptyArt(), el("div", { class: "empty-text" }, text)))
	}

	function addTurnDivider() {
		const last = lastItem()
		if (!last || last.kind === "divider" || last.kind === "user") return
		add({ kind: "divider", text: TURN_DIVIDER_LABEL })
	}

	function flushTurnDivider() {
		if (Date.now() - lastUpdateAt < 200) return
		addTurnDivider()
	}

	function appendUser(rawText) {
		const text = cleanUserText(rawText)
		if (!text) return null
		const last = lastItem()
		if (last?.kind === "user" && last.text === text) return last
		addTurnDivider()
		const item = add({ kind: "user", text })
		turnStartedAt = Date.now()
		lastUserItemId = item?.id ?? null
		return item
	}

	function recordTurn() {
		if (!lastUserItemId || !turnStartedAt) return
		turnInfo.set(lastUserItemId, { ms: Date.now() - turnStartedAt })
		turnStartedAt = 0
		for (const item of items) if (item.kind === "assistant") update(item)
	}

	function formatDuration(ms) {
		if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`
		const seconds = Math.round(ms / 100) / 10
		if (seconds < 60) return `${seconds}s`
		return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
	}

	function copyText(text, button, title, failure) {
		if (!navigator.clipboard?.writeText) return toast(failure, "error")
		navigator.clipboard.writeText(text ?? "").then(
			() => {
				button.title = "Copied"
				setTimeout(() => {
					button.title = title
				}, 1200)
			},
			() => toast(failure, "error"),
		)
	}

	function copyResponse(item, button) {
		copyText(item.text ?? "", button, "Copy response", "Could not copy the response.")
	}

	function copyPrompt(item, button) {
		const parts = item.parts?.filter((part) => part.type === "text") ?? null
		const text = parts ? parts.map((part) => part.text ?? "").join("") : (item.text ?? "")
		copyText(text.trim(), button, "Copy prompt", "Could not copy the prompt.")
	}

	function scrollToItem(target) {
		const node = target ? nodes.get(target.id) : null
		node?.scrollIntoView({ behavior: "smooth", block: "center" })
	}

	/** The file a tool call is about: its input, the ACP locations, or the path in its title. */
	function toolPath(item) {
		const fromInput = toolPaths(item.rawInput)[0]
		if (fromInput) return fromInput
		const location = item.locations?.[0]?.path
		if (location) return location
		const tokens = String(item.title ?? "").split(/\s+/).reverse()
		return tokens.find((token) => /[./]/.test(token) && !token.endsWith(":")) ?? null
	}

	/** Resolve a tool path against the session's project. */
	function absolutePath(target) {
		const root = app.state.sessions.find((entry) => entry.sessionId === app.state.activeSessionId)?.projectPath ?? ""
		const isAbsolute = /^[a-zA-Z]:/.test(target) || target.startsWith("/")
		return isAbsolute ? target : `${root}/${target}`.split(String.fromCharCode(92)).join("/")
	}

	function toolPaths(rawInput) {
		if (!rawInput || typeof rawInput !== "object") return []
		const list = []
		if (typeof rawInput.path === "string") list.push(rawInput.path)
		if (Array.isArray(rawInput.paths)) list.push(...rawInput.paths.filter((entry) => typeof entry === "string"))
		if (Array.isArray(rawInput.files)) {
			for (const file of rawInput.files) if (typeof file?.path === "string") list.push(file.path)
		}
		return list
	}

	function appendAssistantInstant(text) {
		const last = lastItem()
		if (last?.kind === "assistant" && last.text === text) return
		add({ kind: "assistant", text, shown: text })
	}

	function appendStream(kind, text) {
		if (!text) return
		let item = lastItem()
		if (!item || item.kind !== kind || item.closed) {
			item = add({ kind, text: "", shown: "", streaming: true, open: false })
		}
		item.text += text
		item.streaming = true
		reveal.push(item.id, item.text, (shown, done) => {
			item.shown = shown
			if (done) item.streaming = false
			update(item)
		})
	}

	function upsertTool(call) {
		upsertToolInner(call)
		if (call.status !== "completed") return
		const name = call.name ?? ""
		if (WRITING_TOOLS.has(name)) {
			// The editor pane shows the file the agent just changed, not a stale copy.
			for (const path of toolPaths(call.rawInput)) app.panels?.refreshFile?.(path)
		}
		// Writes, deletes and shell commands can all change the tree, so it reloads once per burst.
		if (TREE_TOOLS.has(name)) app.panels?.refreshTreeSoon?.()
	}

	function upsertToolInner(call) {
		const existing = toolIndex.get(call.toolCallId)
		const name = call.name ?? existing?.name ?? "tool"
		// The respond tool is an internal turn marker: its text arrives as an assistant message.
		if (name === "respond") return
		let item = existing
		if (!item) {
			item = push({ kind: "tool", toolCallId: call.toolCallId, name, title: "", status: "pending", content: [], open: false, startedAt: Date.now() })
			if (messagesEl.querySelector(".empty")) messagesEl.replaceChildren()
			mount(item)
			prune()
		}
		if (call.name !== undefined) item.name = call.name
		if (call.locations !== undefined) item.locations = call.locations
		if (call.title !== undefined) item.title = call.title
		if (call.status !== undefined) item.status = call.status
		if (call.content !== undefined) item.content = call.content
		if (call.rawInput !== undefined) item.rawInput = call.rawInput
		if (call.rawOutput !== undefined) item.rawOutput = call.rawOutput
		const finished = item.status === "completed" || item.status === "failed"
		if (finished && !item.endedAt) item.endedAt = Date.now()
		if (!item.userToggled) item.open = !finished
		update(item)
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

	function buildFromTranscript(messages) {
		const pendingTools = []
		deferMount = true
		for (const message of messages) {
			for (const part of message.parts) {
				if (part.type === "text") {
					if (message.role === "user") {
						appendUser(part.text)
					} else {
						const text = String(part.text ?? "").trim()
						if (text) appendAssistantInstant(text)
					}
				} else if (part.type === "thinking") {
					push({ kind: "thinking", text: part.text, shown: part.text, open: false })
				} else if (part.type === "tool_use") {
					if (part.name === "respond") {
						const text = String(part.input?.text ?? "").trim()
						if (text) appendAssistantInstant(text)
						pendingTools.push(null)
						continue
					}
					const item = push({
						kind: "tool",
						toolCallId: `t${nextId++}`,
						name: part.name,
						title: "",
						status: "completed",
						content: [],
						rawInput: part.input,
						open: false,
					})
					pendingTools.push(item)
				} else if (part.type === "tool_result") {
					const target = pendingTools.shift()
					if (target) target.rawOutput = part.text
				}
			}
		}
	}

	function mountWindow() {
		renderStart = Math.max(0, items.length - WINDOW)
		for (let index = renderStart; index < items.length; index++) mount(items[index])
		ensureEarlier()
	}

	// ------------------------------------------------------------ permissions
	async function resolvePermission(item, optionId) {
		const sessionId = app.state.activeSessionId
		try {
			await api.post(`/api/sessions/${encodeURIComponent(sessionId)}/permission`, { requestId: item.requestId, optionId })
			item.resolved = true
			item.outcome = item.options.find((option) => option.optionId === optionId)?.name ?? "allowed"
			update(item)
		} catch (error) {
			toast(error.message, "error")
		}
	}

	// ------------------------------------------------------------ config
	function optionRow(option) {
		if (option.type === "boolean") {
			const input = el("input", { type: "checkbox", onchange: () => setConfig(option.id, input.checked) })
			input.checked = Boolean(option.currentValue)
			return el("label", { class: "opt-row" }, el("span", { class: "opt-label" }, option.name ?? option.id), el("span", { class: "switch" }, input, el("span")))
		}
		const select = el("select", { class: "select", onchange: () => setConfig(option.id, select.value) })
		for (const choice of option.options ?? []) select.append(el("option", { value: choice.value }, choice.name ?? choice.value))
		select.value = String(option.currentValue ?? "")
		return el("label", { class: "opt-row" }, el("span", { class: "opt-label" }, option.name ?? option.id), select)
	}

	function fillSelect(select, option) {
		if (!option || option.type !== "select") {
			select.hidden = true
			return
		}
		select.hidden = false
		select.replaceChildren()
		for (const choice of option.options ?? []) select.append(el("option", { value: choice.value }, choice.name ?? choice.value))
		select.value = String(option.currentValue ?? "")
	}

	function setConfigOptions(options) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.configOptions = options ?? []
		const byId = new Map(runtime.configOptions.map((option) => [option.id, option]))
		fillSelect(effortSelect, byId.get("reasoning_effort"))
		fillSelect(modelSelect, byId.get("model"))
		const yoloOption = byId.get("yolo")
		yoloToggle.hidden = !yoloOption
		if (yoloOption) yolo.checked = Boolean(yoloOption.currentValue)
		const rest = runtime.configOptions.filter((option) => !BAR_OPTIONS.has(option.id))
		optionsBody.replaceChildren(...rest.map(optionRow))
		optionsBtn.hidden = rest.length === 0
		if (rest.length === 0) optionsPopover.hidden = true
	}

	function setMode(modeId) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.currentModeId = modeId
		const option = (runtime.configOptions ?? []).find((entry) => entry.id === "mode")
		if (option) option.currentValue = modeId
		setConfigOptions(runtime.configOptions)
	}

	function setUsage(usage) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		const runtime = (app.state.runtime[sessionId] ??= {})
		runtime.usage = usage
		const used = Number(usage?.used ?? usage?.tokensIn ?? 0)
		const size = Number(usage?.size ?? usage?.contextWindow ?? 0)
		const percent = size > 0 ? Math.min(100, Math.round((used / size) * 100)) : 0
		ctxFill.style.strokeDashoffset = String(RING * (1 - percent / 100))
		ctxLabel.textContent = `${percent}%`
		ctxMeter.dataset.level = percent >= 85 ? "high" : percent >= 60 ? "mid" : "low"
		ctxMeter.title = size > 0 ? `Context: ${formatTokens(used)} of ${formatTokens(size)}` : "Context usage"
	}

	function setBusy(value, { flush = true } = {}) {
		const was = busy
		busy = Boolean(value)
		stopBtn.hidden = !busy
		sendBtn.disabled = textarea.disabled
		sendBtn.title = busy ? "Queue this message (the agent is busy)" : "Send"
		sendBtn.textContent = busy ? "Queue" : "Send"
		if (was && !busy && flush) flushQueue()
	}

	// ------------------------------------------------------------ queued messages
	function queueKey(sessionId) {
		return `dirac.queue.${sessionId}`
	}

	function loadQueue(sessionId) {
		if (!sessionId) return []
		if (queues.has(sessionId)) return queues.get(sessionId)
		let list = []
		try {
			const stored = JSON.parse(localStorage.getItem(queueKey(sessionId)) ?? "[]")
			if (Array.isArray(stored)) list = stored.filter((entry) => entry && typeof entry.text === "string")
		} catch {
			list = []
		}
		queues.set(sessionId, list)
		return list
	}

	function saveQueue(sessionId) {
		if (!sessionId) return
		try {
			localStorage.setItem(queueKey(sessionId), JSON.stringify(loadQueue(sessionId)))
		} catch {
			// storage is optional
		}
	}

	function activeQueue() {
		return loadQueue(app.state.activeSessionId)
	}

	function renderQueue() {
		if (!queueEl) return
		const list = activeQueue()
		queueEl.hidden = list.length === 0
		if (!list.length) {
			queueEl.replaceChildren()
			return
		}
		const head = el(
			"div",
			{ class: "queue-head" },
			el(
				"button",
				{
					type: "button",
					class: "queue-toggle",
					"aria-expanded": String(!queueCollapsed),
					onclick: () => {
						queueCollapsed = !queueCollapsed
						renderQueue()
					},
				},
				icon(queueCollapsed ? "chevronRight" : "chevronDown"),
				el("span", {}, `${list.length} Queued Message${list.length === 1 ? "" : "s"}`),
			),
			el("button", { type: "button", class: "queue-clear", onclick: () => clearQueue() }, "Clear All"),
		)
		const rows = queueCollapsed
			? []
			: list.map((entry) =>
					el(
						"div",
						{
							class: "queue-item",
							tabindex: "0",
							dataset: { id: entry.id },
							onkeydown: (event) => {
								if (event.key !== "Enter" || event.target !== event.currentTarget) return
								event.preventDefault()
								sendNow(entry.id)
							},
						},
						el("span", { class: "queue-dot" }),
						el("span", { class: "queue-text", title: entry.text }, entry.text),
						el(
							"span",
							{ class: "queue-actions" },
							el(
								"button",
								{
									type: "button",
									class: "queue-btn",
									title: "Delete",
									"aria-label": "Delete queued message",
									onclick: (event) => {
										event.stopPropagation()
										removeQueued(entry.id)
									},
								},
								icon("trash"),
							),
							el(
								"button",
								{
									type: "button",
									class: "queue-btn",
									title: "Edit",
									"aria-label": "Edit queued message",
									onclick: (event) => {
										event.stopPropagation()
										editQueued(entry.id)
									},
								},
								icon("edit"),
							),
							el(
								"button",
								{
									type: "button",
									class: "queue-send",
									title: "Send now",
									onclick: (event) => {
										event.stopPropagation()
										sendNow(entry.id)
									},
								},
								"Send Now",
								el("kbd", {}, "Enter"),
							),
						),
					),
				)
		queueEl.replaceChildren(head, ...(rows.length ? [el("div", { class: "queue-list" }, ...rows)] : []))
	}

	function enqueue(text) {
		const sessionId = app.state.activeSessionId
		if (!sessionId) return
		loadQueue(sessionId).push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text })
		saveQueue(sessionId)
		renderQueue()
	}

	function removeQueued(id) {
		const sessionId = app.state.activeSessionId
		const list = loadQueue(sessionId)
		const index = list.findIndex((entry) => entry.id === id)
		if (index === -1) return
		list.splice(index, 1)
		saveQueue(sessionId)
		renderQueue()
	}

	function clearQueue() {
		const sessionId = app.state.activeSessionId
		loadQueue(sessionId).length = 0
		saveQueue(sessionId)
		renderQueue()
	}

	function editQueued(id) {
		const entry = activeQueue().find((item) => item.id === id)
		if (!entry) return
		removeQueued(id)
		textarea.value = textarea.value.trim() ? `${textarea.value}\n${entry.text}` : entry.text
		textarea.focus()
		textarea.setSelectionRange(textarea.value.length, textarea.value.length)
		autoGrow()
		syncHighlight()
	}

	async function deliver(text) {
		const sessionId = app.state.activeSessionId
		const session = app.state.sessions.find((entry) => entry.sessionId === sessionId)
		if (!session || session.readOnly) throw new Error("This session is read-only.")
		await app.ensureSessionOpen(session)
		// Split the text at the image tokens so text and images keep their order on the wire.
		const parts = []
		let cursor = 0
		for (const match of text.matchAll(IMAGE_TOKEN_PATTERN)) {
			const before = text.slice(cursor, match.index)
			if (before) parts.push({ type: "text", text: before })
			const attachment = attachmentById(Number(match[1]))
			if (attachment) parts.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType, name: attachment.name })
			cursor = match.index + match[0].length
		}
		const tail = text.slice(cursor)
		if (tail || !parts.length) parts.push({ type: "text", text: tail })
		const sent = attachments.splice(0, attachments.length)
		busy = true
		try {
			await api.post(`/api/sessions/${encodeURIComponent(sessionId)}/prompt`, { text, parts })
		} catch (error) {
			for (const image of sent) attachments.push(image)
			// A rejection because the agent is still working leaves the turn running.
			busy = /already running a turn/i.test(error.message)
			throw error
		}
		// Only now is the turn really running, so a rejected prompt leaves no phantom bubble.
		const item = appendUser(text)
		if (item) {
			item.parts = parts
			update(item)
		}
		const rect = sendBtn.getBoundingClientRect()
		app.hud?.burst(rect.left + rect.width / 2, rect.top + rect.height / 2)
		app.hud?.press(sendBtn)
	}

	async function sendNow(id) {
		const list = activeQueue()
		const index = list.findIndex((entry) => entry.id === id)
		if (index === -1) return
		const [entry] = list.splice(index, 1)
		saveQueue(app.state.activeSessionId)
		renderQueue()
		try {
			await deliver(entry.text)
		} catch (error) {
			list.splice(index, 0, entry)
			saveQueue(app.state.activeSessionId)
			renderQueue()
			const busy = /already running a turn/i.test(error.message)
			toast(busy ? "The agent is still working, so the message stays queued." : error.message, "error")
		}
	}

	async function flushQueue() {
		const list = activeQueue()
		if (!list.length || busy || flushing) return
		flushing = true
		const [entry] = list.splice(0, 1)
		saveQueue(app.state.activeSessionId)
		renderQueue()
		try {
			await deliver(entry.text)
		} catch (error) {
			list.unshift(entry)
			saveQueue(app.state.activeSessionId)
			renderQueue()
			toast(error.message, "error")
		} finally {
			flushing = false
		}
	}

	// ------------------------------------------------------------ head + session
	function renderHead(session) {
		headEl.replaceChildren()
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
		currentSessionId = session?.sessionId ?? null
		renderHead(session)
		clear()
		syncHighlight()
		const readOnly = !session || session.readOnly
		textarea.disabled = readOnly
		sendBtn.disabled = readOnly
		sendBtn.hidden = readOnly
		textarea.placeholder = !session
			? "No session selected. Pick a thread on the left, or press New."
			: session.readOnly
				? "This Zed session is read-only. Create a session in this project to continue."
				: "Ask Dirac…  (Enter to send, Shift+Enter for a new line)"
		effortSelect.hidden = true
		modelSelect.hidden = true
		yoloToggle.hidden = true
		optionsBtn.hidden = true
		optionsPopover.hidden = true
		attachPopover.hidden = true
		ctxFill.style.strokeDashoffset = String(RING)
		ctxLabel.textContent = "0%"
		ctxMeter.dataset.level = "low"
		setBusy(Boolean(app.state.runtime?.[session?.sessionId]?.busy), { flush: false })
		turnDecision = null
		renderQueue()
		autoGrow()
		const stageTitle = $("#stage .stage-title")
		const stageSub = $("#stage .stage-sub")
		if (stageTitle) {
			const title = session?.title ?? ""
			stageTitle.replaceChildren(...(session ? [title.length > 44 ? `${title.slice(0, 43)}…` : title] : ["No session", document.createElement("br"), "selected"]))
		}
		if (stageSub) {
			stageSub.textContent = session
				? "This session is empty. Ask Dirac anything, or grab a chip to start."
				: "Pick a thread on the left, or start a new one. Grab the chips, click the core."
		}
		if (!session) showEmpty("Select a session on the left, or create one.")
		else if (!session.readOnly) showEmpty("Ask Dirac anything about this project.")
	}

	async function loadTranscript(session) {
		const source = session.source === "zed" ? "zed" : "frontend"
		const { messages } = await api.get(`/api/sessions/${encodeURIComponent(session.sessionId)}/transcript?source=${source}`)
		if (app.state.activeSessionId !== session.sessionId) return
		clear()
		buildFromTranscript(messages)
		deferMount = false
		if (!items.length) {
			showEmpty("No messages in this session's current history.")
			return
		}
		mountWindow()
		addTurnDivider()
		scrollToEnd(true)
		// Layout can settle after the first frame (fonts, code blocks), so land on the bottom again.
		setTimeout(() => scrollToEnd(true), 150)
	}

	function waitForQuiet(ms = 300) {
		return new Promise((resolve) => {
			const check = () => {
				if (Date.now() - lastUpdateAt >= ms) resolve()
				else setTimeout(check, 60)
			}
			check()
		})
	}

	// ------------------------------------------------------------ events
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
		const item = {
			kind: "permission",
			requestId: event.requestId,
			title: `Allow ${toolCall.title || toolCall.name || "tool"}?`,
			options: event.options ?? [],
			resolved: false,
			toolCall,
		}
		add(item)
		app.hud?.pulse()
		if (!turnDecision) return
		const wanted = item.options.find((option) => String(option.kind ?? "").startsWith(turnDecision))
		if (wanted) resolvePermission(item, wanted.optionId)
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
		turnDecision = null
		recordTurn()
		reveal.flushAll()
		for (const item of items) {
			if (item.kind !== "thinking" || !item.open || item.userToggled) continue
			item.open = false
			const node = nodes.get(item.id)
			if (!node) continue
			const fresh = render(item)
			node.replaceWith(fresh)
			nodes.set(item.id, fresh)
		}
		if (event.stopReason === "cancelled") add({ kind: "notice", text: "Turn cancelled." })
		else addTurnDivider()
		app.hud?.sweep()
	}

	function handlePromptError(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		turnDecision = null
		recordTurn()
		reveal.flushAll()
		add({ kind: "notice", error: true, text: `Turn failed: ${event.error}` })
	}

	function handleAgentExit(event) {
		if (event.sessionId !== app.state.activeSessionId) return
		reveal.flushAll()
		if (event.reason === "restart") {
			add({ kind: "notice", text: "Agent reloaded to apply the change." })
			return
		}
		add({
			kind: "notice",
			text: "The agent process stopped.",
			actionLabel: "Reopen",
			action: () => app.reopenActiveSession(),
		})
	}

	// ------------------------------------------------------------ composer
	/** Marks quotes, list bullets, bold and code as you type; the textarea sits on top. */
	function highlightPrompt(text) {
		return String(text ?? "")
			.split("\n")
			.map((line) => {
				const quote = line.match(/^(\s*>)(.*)$/)
				if (quote) return `<span class="hl-quote">${escapeHtml(quote[1] + quote[2])}</span>`
				const list = line.match(/^(\s*)([-*+]|\d+[.)])(\s)(.*)$/)
				if (list) return `${escapeHtml(list[1])}<span class="hl-list">${escapeHtml(list[2])}</span>${escapeHtml(list[3])}${inlineMarks(list[4])}`
				return inlineMarks(line)
			})
			.join("\n")
	}

	function inlineMarks(text) {
		return escapeHtml(text)
			.replace(new RegExp(`(${IMAGE_TOKEN} (\\d+))`, "g"), '<span class="attach-chip" data-image="$2">$1</span>')
			.replace(/(^|\s)([@/][^\s@/]*)/g, '$1<span class="hl-mention">$2</span>')
			.replace(/\*\*([^*]+)\*\*/g, '<span class="hl-strong">**$1**</span>')
			.replace(/`([^`]+)`/g, '<span class="hl-code">`$1`</span>')
	}

	function syncHighlight() {
		if (!highlightEl) return
		highlightEl.innerHTML = `${highlightPrompt(textarea.value)}${textarea.value.endsWith("\n") ? " " : ""}`
		highlightEl.scrollTop = textarea.scrollTop
	}

	function autoGrow() {
		textarea.style.height = "auto"
		// A squeezed or hidden prompt wraps its placeholder one character per line, which would
		// otherwise pin the height at the maximum; leave it to CSS until there is room again.
		if (textarea.clientWidth < 120) {
			textarea.style.height = ""
			return
		}
		const max = form.classList.contains("expanded") ? Math.round(window.innerHeight * 0.6) : 240
		textarea.style.height = `${Math.min(max, textarea.scrollHeight)}px`
	}

	const chatPane = $("#pane-chat")
	if (chatPane && typeof ResizeObserver !== "undefined") {
		new ResizeObserver(() => autoGrow()).observe(chatPane)
	}

	function insertText(text) {
		const start = textarea.selectionStart ?? textarea.value.length
		const end = textarea.selectionEnd ?? textarea.value.length
		textarea.setRangeText(text, start, end, "end")
		textarea.focus()
		autoGrow()
	}

	function closePopovers() {
		optionsPopover.hidden = true
		attachPopover.hidden = true
	}

	async function pickFile() {
		const session = app.state.sessions.find((entry) => entry.sessionId === app.state.activeSessionId)
		const root = session?.projectPath ?? ""
		const input = el("input", { type: "text", value: root, spellcheck: "false" })
		const list = el("div", { class: "dir-list" })
		const status = el("div", { class: "hint" }, "Pick a file to reference.")
		const insert = (text) => {
			insertText(`@${text} `)
			close()
		}
		async function browse(path) {
			try {
				const data = await api.get(`/api/fs/list?path=${encodeURIComponent(path ?? "")}`)
				input.value = data.path
				list.replaceChildren()
				if (data.parent) list.append(el("div", { class: "dir-row up", onclick: () => browse(data.parent) }, ".."))
				for (const entry of data.entries) {
					list.append(
						el(
							"div",
							{ class: "dir-row", onclick: () => (entry.type === "dir" ? browse(entry.path) : insert(entry.path)) },
							entry.name,
						),
					)
				}
				status.textContent = `${data.entries.length} entries`
			} catch (error) {
				status.textContent = error.message
			}
		}
		const { close } = openModal({
			title: "Insert file path",
			content: el("div", {}, el("div", { class: "row" }, input), list, status),
			footer: [
				el("button", { class: "btn ghost", onclick: () => close() }, "Cancel"),
				el("button", { class: "btn primary", onclick: () => insert(input.value.trim()) }, "Insert"),
			],
		})
		browse(root)
	}

	function attachPreview() {
		const file = app.state.openFiles.find((entry) => entry.path === app.state.activeFile)
		if (!file) {
			toast("Open a file in the editor first.", "error")
			return
		}
		insertText(`\n\`\`\`${file.language}\n${file.content.slice(0, 6000)}\n\`\`\`\n`)
	}

	function attachSelection() {
		const selection = app.panels?.getSelection?.()
		if (!selection) {
			toast("Select some text in the editor first.", "error")
			return
		}
		insertText(`\n\`\`\`\n${selection}\n\`\`\`\n`)
	}

	async function send() {
		const text = textarea.value.trim()
		mention.close()
		const sessionId = app.state.activeSessionId
		if (!text || !sessionId) return
		const session = app.state.sessions.find((entry) => entry.sessionId === sessionId)
		if (!session || session.readOnly) {
			toast("This session is read-only.", "error")
			return
		}
		textarea.value = ""
		syncHighlight()
		autoGrow()
		if (busy) {
			enqueue(text)
			return
		}
		try {
			await deliver(text)
		} catch (error) {
			if (/already running a turn/i.test(error.message)) {
				enqueue(text)
				return
			}
			textarea.value = text
			syncHighlight()
			autoGrow()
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
		if (mention.isOpen()) return
		if (event.key === "Escape" && form.classList.contains("expanded")) {
			event.preventDefault()
			expandBtn.click()
			return
		}
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault()
			send()
		}
	})
	textarea.addEventListener("input", () => {
		autoGrow()
		syncHighlight()
	})
	textarea.addEventListener("scroll", syncHighlight)
	effortSelect.addEventListener("change", () => setConfig("reasoning_effort", effortSelect.value))
	modelSelect.addEventListener("change", () => setConfig("model", modelSelect.value))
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
	optionsBtn.addEventListener("click", (event) => {
		event.stopPropagation()
		attachPopover.hidden = true
		optionsPopover.hidden = !optionsPopover.hidden
	})
	attachBtn.addEventListener("click", (event) => {
		event.stopPropagation()
		optionsPopover.hidden = true
		attachPopover.hidden = !attachPopover.hidden
	})
	$("#attach-file").addEventListener("click", () => {
		closePopovers()
		pickFile()
	})
	$("#attach-preview").addEventListener("click", () => {
		closePopovers()
		attachPreview()
	})
	$("#attach-selection").addEventListener("click", () => {
		closePopovers()
		attachSelection()
	})

	// ------------------------------------------------------------ image attachments
	// Images live in the prompt text as a token ("<icon> Image 1") that the highlight layer
	// paints as a pill, so they keep their place relative to what is typed around them.
	const MAX_ATTACHMENTS = 8
	const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
	const hoverPreview = $("#attach-hover")

	function attachmentById(id) {
		return attachments.find((entry) => entry.id === id) ?? null
	}

	/** Drop attachments whose token the user deleted from the text. */
	function pruneAttachments() {
		const present = new Set([...textarea.value.matchAll(IMAGE_TOKEN_PATTERN)].map((match) => Number(match[1])))
		for (let index = attachments.length - 1; index >= 0; index--) {
			if (!present.has(attachments[index].id)) attachments.splice(index, 1)
		}
	}

	function nextAttachmentId() {
		let id = 1
		while (attachmentById(id)) id += 1
		return id
	}

	function addAttachment(file) {
		if (!file?.type?.startsWith("image/")) {
			toast("Only images can be attached.", "error")
			return
		}
		if (attachments.length >= MAX_ATTACHMENTS) {
			toast(`At most ${MAX_ATTACHMENTS} images per message.`, "error")
			return
		}
		if (file.size > MAX_ATTACHMENT_BYTES) {
			toast("That image is larger than 8 MB.", "error")
			return
		}
		const reader = new FileReader()
		reader.onload = () => {
			const result = String(reader.result ?? "")
			const data = result.includes(",") ? result.slice(result.indexOf(",") + 1) : result
			const id = nextAttachmentId()
			attachments.push({ id, name: file.name || "image", mimeType: file.type, data })
			const start = textarea.selectionStart ?? textarea.value.length
			const end = textarea.selectionEnd ?? textarea.value.length
			const token = `${imageToken(id)} `
			textarea.setRangeText(token, start, end, "end")
			textarea.focus()
			autoGrow()
			syncHighlight()
		}
		reader.onerror = () => toast("Could not read that image.", "error")
		reader.readAsDataURL(file)
	}

	function hideHoverPreview() {
		if (hoverPreview) hoverPreview.hidden = true
	}

	textarea.addEventListener("mousemove", (event) => {
		if (!hoverPreview || !highlightEl) return
		const pill = [...highlightEl.querySelectorAll(".attach-chip")].find((node) => {
			const rect = node.getBoundingClientRect()
			return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
		})
		const attachment = pill ? attachmentById(Number(pill.dataset.image)) : null
		if (!attachment) {
			hideHoverPreview()
			return
		}
		hoverPreview.src = `data:${attachment.mimeType};base64,${attachment.data}`
		const rect = pill.getBoundingClientRect()
		hoverPreview.hidden = false
		hoverPreview.style.left = `${Math.max(8, Math.min(window.innerWidth - 428, rect.left))}px`
		hoverPreview.style.top = `${Math.max(8, rect.top - hoverPreview.offsetHeight - 10)}px`
	})
	textarea.addEventListener("mouseleave", hideHoverPreview)
	textarea.addEventListener("input", pruneAttachments)
	textarea.addEventListener("paste", (event) => {
		const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"))
		if (!files.length) return
		event.preventDefault()
		for (const file of files) addAttachment(file)
	})
	form.addEventListener("dragover", (event) => event.preventDefault())
	form.addEventListener("drop", (event) => {
		const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith("image/"))
		if (!files.length) return
		event.preventDefault()
		for (const file of files) addAttachment(file)
	})
	const imageInput = $("#image-input")
	$("#attach-image")?.addEventListener("click", () => {
		closePopovers()
		imageInput?.click()
	})
	imageInput?.addEventListener("change", () => {
		for (const file of imageInput.files ?? []) addAttachment(file)
		imageInput.value = ""
	})
	document.addEventListener("click", (event) => {
		if (optionsPopover.hidden && attachPopover.hidden) return
		if (event.target.closest?.("#options-popover, #attach-popover, #options-btn, #attach-btn")) return
		closePopovers()
	})
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape") closePopovers()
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
		get currentSessionId() {
			return currentSessionId
		},
		hasContent,
		setUsage,
		flushTurnDivider,
		waitForQuiet,
	}
}
