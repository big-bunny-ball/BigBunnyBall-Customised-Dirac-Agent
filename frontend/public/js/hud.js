// HUD orchestrator: shader backdrop, cel-shaded core, canvas 2D effects, the Matter.js toolbox,
// skins, the readout strip and GSAP micro-motion. Nothing runs under reduced motion, and every
// layer idles when it has nothing to draw.

import { $ } from "./util.js"
import { createBackdrop } from "./hud-three.js"
import { createCore } from "./hud-core.js"
import { createFx } from "./hud-fx.js"
import { createBin } from "./hud-physics.js"

const SKINS = ["volt", "blaze", "forest", "cryo", "sakura"]

function read(key, fallback) {
	try {
		return localStorage.getItem(key) || fallback
	} catch {
		return fallback
	}
}

function write(key, value) {
	try {
		localStorage.setItem(key, value)
	} catch {
		/* storage is unavailable in private windows */
	}
}

export function initHud() {
	const root = document.documentElement
	const gsap = globalThis.gsap ?? null
	const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
	if (reduced) root.dataset.motion = "reduced"
	const backdrop = reduced ? null : createBackdrop($("#hud-backdrop"))
	const fx = reduced ? null : createFx($("#hud-fx"))

	const messages = $("#messages")
	const stageCore = $("#stage-core")
	const binHost = $("#stage-bin")
	const statusPill = $("#status-pill")
	const skinButtons = [...document.querySelectorAll("#skins .skin-btn")]
	const roFps = $("#ro-fps")

	const storedSkin = read("dirac.skin", "volt")
	let theme = root.dataset.theme === "hud" ? "hud" : "zed"
	let skin = SKINS.includes(storedSkin) ? storedSkin : "volt"
	let core = null
	let bin = null
	let built = false
	let stageLive = false
	let hidden = document.hidden
	let booted = false

	const on = () => theme === "hud" && !reduced

	function tick(node) {
		if (!gsap || !node) return
		gsap.fromTo(node, { y: -5, opacity: 0.3 }, { y: 0, opacity: 1, duration: 0.24, ease: "expo.out", overwrite: true })
	}

	function enterStage() {
		if (!gsap || booted) return
		booted = true
		gsap.from("#stage .stage-head", { x: -30, opacity: 0, duration: 0.5, ease: "expo.out", clearProps: "transform,opacity" })
		gsap.from("#stage .stage-core, #stage .stage-bin", {
			y: 22,
			opacity: 0,
			duration: 0.5,
			delay: 0.08,
			stagger: 0.07,
			ease: "expo.out",
			clearProps: "transform,opacity",
		})
	}

	function insertLabel(label) {
		const prompt = $("#prompt")
		if (!prompt || prompt.disabled) return
		prompt.focus()
		const start = prompt.selectionStart ?? prompt.value.length
		const end = prompt.selectionEnd ?? prompt.value.length
		prompt.value = `${prompt.value.slice(0, start)}${label}${prompt.value.slice(end)}`
		const caret = start + label.length
		prompt.setSelectionRange(caret, caret)
		prompt.dispatchEvent(new Event("input", { bubbles: true }))
	}

	function syncBusy() {
		const busy = statusPill?.dataset.state === "busy"
		core?.setBusy(busy)
		const hint = stageCore?.querySelector(".stage-hint")
		if (hint) hint.textContent = busy ? "Working…" : "Click to power up"
	}

	function buildStage() {
		if (built) return
		built = true
		core = createCore(stageCore)
		core?.setColors()
		syncBusy()
		bin = createBin(binHost, { onPick: insertLabel })
		enterStage()
	}

	function syncStage() {
		const visible = Boolean(messages?.querySelector(".empty"))
		const live = visible && on() && !hidden
		if (live && !built) buildStage()
		if (live === stageLive) return
		stageLive = live
		core?.setActive(live)
		bin?.setPaused(!live)
	}

	function applySkin(next, persist = true) {
		skin = SKINS.includes(next) ? next : "volt"
		root.dataset.skin = skin
		for (const button of skinButtons) button.classList.toggle("active", button.dataset.skin === skin)
		if (persist) write("dirac.skin", skin)
		backdrop?.setColors()
		fx?.setColors()
		core?.setColors()
		bin?.refresh()
	}

	function applyTheme() {
		backdrop?.setActive(on())
		backdrop?.setColors()
		fx?.setColors()
		core?.setColors()
		if (!on()) fx?.clear()
		syncStage()
	}


	function centreOf(element) {
		const rect = element.getBoundingClientRect()
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
	}

	for (const button of skinButtons) {
		button.addEventListener("click", () => {
			applySkin(button.dataset.skin)
			const point = centreOf(button)
			fx?.burst(point.x, point.y, undefined, 12)
			backdrop?.pulse()
		})
	}

	$("#bin-shake")?.addEventListener("click", (event) => {
		bin?.shake()
		const point = centreOf(event.currentTarget)
		fx?.burst(point.x, point.y, undefined, 10)
	})

	$("#bin-zero")?.addEventListener("click", (event) => {
		const zero = bin?.toggleZeroG()
		event.currentTarget.classList.toggle("active", Boolean(zero))
	})

	$("#bin-reset")?.addEventListener("click", () => bin?.reset())

	window.addEventListener("hud:core", (event) => {
		const { x, y } = event.detail || {}
		if (typeof x === "number") {
			fx?.ring(x, y)
			backdrop?.pulse(x, y)
		} else {
			backdrop?.pulse()
		}
	})

	window.addEventListener("resize", () => {
		backdrop?.resize()
		fx?.resize()
		core?.resize()
		bin?.resize()
	})

	document.addEventListener("visibilitychange", () => {
		hidden = document.hidden
		backdrop?.setPaused(hidden)
		core?.setPaused(hidden)
		syncStage()
	})

	if (messages) {
		new MutationObserver(() => syncStage()).observe(messages, { childList: true, subtree: true })
	}
	if (statusPill) {
		new MutationObserver(syncBusy).observe(statusPill, { attributes: true, attributeFilter: ["data-state"] })
	}

	if (!reduced) {
		let frames = 0
		let mark = performance.now()
		const loop = (now) => {
			frames++
			if (now - mark >= 1000) {
				if (roFps) roFps.textContent = String(Math.round((frames * 1000) / (now - mark)))
				frames = 0
				mark = now
			}
			requestAnimationFrame(loop)
		}
		requestAnimationFrame(loop)
	}

	applySkin(skin, false)
	applyTheme()

	return {
		get active() {
			return on()
		},
		get skin() {
			return skin
		},
		setTheme(next) {
			theme = next === "hud" ? "hud" : "zed"
			applyTheme()
		},
		setSkin(next) {
			applySkin(next)
		},
		burst(x, y, color, count) {
			if (on()) fx?.burst(x, y, color, count)
		},
		sweep() {
			if (!on()) return
			fx?.sweep()
			backdrop?.pulse()
		},
		pulse() {
			if (on()) backdrop?.pulse()
		},
		// Buttons are skewed, so the press is composed on top of the computed transform.
		press(element) {
			if (!element || reduced || !element.animate) return
			const base = getComputedStyle(element).transform
			const from = base === "none" ? "scale(0.92)" : `${base} scale(0.92)`
			const to = base === "none" ? "scale(1)" : `${base} scale(1)`
			element.animate([{ transform: from }, { transform: to }], { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)" })
		},
		toast(node) {
			if (!gsap || !node) return
			gsap.fromTo(node, { x: 26, opacity: 0.4 }, { x: 0, opacity: 1, duration: 0.26, ease: "expo.out", overwrite: true })
		},
		refresh() {
			syncStage()
		},
	}
}
