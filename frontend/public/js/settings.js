// Settings popover: appearance controls plus the agent's context window and condense threshold.

import { api } from "./api.js"
import { $, el } from "./util.js"
import { setIcon } from "./icons.js"

const FONT_KEY = "dirac.chatFontSize"
const FONT_MIN = 13
const FONT_MAX = 22
const FONT_DEFAULT = 16

function applyFontSize(size) {
	document.documentElement.style.setProperty("--chat-font-size", `${size}px`)
}

function storedFontSize() {
	let value = Number.NaN
	try {
		value = Number(localStorage.getItem(FONT_KEY))
	} catch {
		// storage is optional
	}
	return Number.isFinite(value) && value >= FONT_MIN && value <= FONT_MAX ? value : FONT_DEFAULT
}

export function initSettings(app) {
	const button = $("#settings-btn")
	const popover = $("#settings-popover")
	if (!button || !popover) return

	setIcon(button, "sliders")
	const initial = storedFontSize()
	applyFontSize(initial)

	const value = el("span", { class: "opt-value" }, `${initial}px`)
	const slider = el("input", {
		type: "range",
		id: "chat-font-size",
		class: "opt-range",
		min: String(FONT_MIN),
		max: String(FONT_MAX),
		step: "1",
		value: String(initial),
		"aria-label": "Chat font size",
	})
	const sync = () => {
		const size = Number(slider.value)
		applyFontSize(size)
		value.textContent = `${size}px`
		try {
			localStorage.setItem(FONT_KEY, String(size))
		} catch {
			// storage is optional
		}
	}
	slider.addEventListener("input", sync)

	const reset = el("button", { type: "button", class: "btn small" }, "Reset")
	reset.addEventListener("click", () => {
		slider.value = String(FONT_DEFAULT)
		sync()
	})

	// ---------------------------------------------------------------- agent context
	const contextInput = el("input", {
		type: "number",
		id: "context-window",
		class: "opt-number",
		min: "1000",
		step: "1000",
		inputmode: "numeric",
	})
	const condenseInput = el("input", {
		type: "number",
		id: "condense-at",
		class: "opt-number",
		min: "1000",
		step: "1000",
		inputmode: "numeric",
	})
	const status = el("div", { class: "opt-hint", role: "status" }, "The agent picks these up after a reload.")
	const apply = el("button", { type: "button", class: "btn small" }, "Apply and reload agent")

	api.get("/api/settings/context")
		.then((settings) => {
			contextInput.value = String(settings.contextWindow)
			condenseInput.value = String(settings.condenseAt)
		})
		.catch((error) => {
			status.textContent = error.message
		})

	apply.addEventListener("click", async () => {
		apply.disabled = true
		status.textContent = "Applying…"
		try {
			const settings = await api.post("/api/settings/context", {
				contextWindow: Number(contextInput.value),
				condenseAt: Number(condenseInput.value),
				sessionId: app?.state?.activeSessionId ?? null,
			})
			contextInput.value = String(settings.contextWindow)
			condenseInput.value = String(settings.condenseAt)
			status.textContent = "Applied. The agent is reloading."
		} catch (error) {
			status.textContent = error.message
		} finally {
			apply.disabled = false
		}
	})

	popover.replaceChildren(
		el("div", { class: "popover-title" }, "Settings"),
		el(
			"div",
			{ class: "popover-body" },
			el("div", { class: "opt-section" }, "Appearance"),
			el("label", { class: "opt-row", for: "chat-font-size" }, el("span", { class: "opt-label" }, "Chat font size"), value),
			slider,
			el("div", { class: "opt-row" }, el("span", { class: "opt-hint" }, `${FONT_MIN} to ${FONT_MAX} px`), reset),
			el("div", { class: "opt-section" }, "Agent context"),
			el("label", { class: "opt-row", for: "context-window" }, el("span", { class: "opt-label" }, "Max context window"), el("span", { class: "opt-hint" }, "tokens")),
			contextInput,
			el("label", { class: "opt-row", for: "condense-at" }, el("span", { class: "opt-label" }, "Condense at"), el("span", { class: "opt-hint" }, "tokens")),
			condenseInput,
			status,
			el("div", { class: "opt-row" }, el("span", {}), apply),
		),
	)
	popover.setAttribute("role", "dialog")
	popover.setAttribute("aria-label", "Settings")
	popover.hidden = true

	button.addEventListener("click", (event) => {
		event.stopPropagation()
		popover.hidden = !popover.hidden
	})
	document.addEventListener("click", (event) => {
		if (popover.hidden) return
		if (popover.contains(event.target) || button.contains(event.target)) return
		popover.hidden = true
	})
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape") popover.hidden = true
	})
}
