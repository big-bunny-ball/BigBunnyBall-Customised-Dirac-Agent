// Settings popover: appearance controls that persist in localStorage.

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

export function initSettings() {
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

	popover.replaceChildren(
		el("div", { class: "popover-title" }, "Settings"),
		el(
			"div",
			{ class: "popover-body" },
			el("div", { class: "opt-section" }, "Appearance"),
			el("label", { class: "opt-row", for: "chat-font-size" }, el("span", { class: "opt-label" }, "Chat font size"), value),
			slider,
			el("div", { class: "opt-row" }, el("span", { class: "opt-hint" }, `${FONT_MIN} to ${FONT_MAX} px`), reset),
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
