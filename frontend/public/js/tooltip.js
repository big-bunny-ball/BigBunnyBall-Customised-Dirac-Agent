// Tooltip: one delegated tip for anything carrying a title, drawn in the app's own voice.
import { $ } from "./util.js"

export function initTooltips() {
	const tip = $("#tooltip")
	if (!tip) return
	let target = null
	let timer = 0

	function hide() {
		clearTimeout(timer)
		target = null
		tip.classList.remove("show")
	}

	function show(element) {
		// A live title always wins, so a button whose title changes later never keeps a stale tip.
		const text = element.title || element.dataset.tip
		if (!text) return
		element.dataset.tip = text
		element.removeAttribute("title")
		tip.textContent = text
		const rect = element.getBoundingClientRect()
		const box = tip.getBoundingClientRect()
		const x = Math.max(8, Math.min(window.innerWidth - box.width - 8, rect.left + rect.width / 2 - box.width / 2))
		let y = rect.bottom + 10
		if (y + box.height > window.innerHeight - 8) y = rect.top - box.height - 10
		tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
		tip.classList.add("show")
	}

	document.addEventListener("pointerover", (event) => {
		const element = event.target.closest?.("[title], [data-tip]")
		if (!element || element === target) return
		hide()
		target = element
		timer = setTimeout(() => show(element), 320)
	})
	document.addEventListener("pointerout", (event) => {
		if (target && event.target.closest?.("[title], [data-tip]") === target) hide()
	})
	document.addEventListener("pointerdown", hide, true)
	document.addEventListener("keydown", hide)
	window.addEventListener("scroll", hide, true)
}
