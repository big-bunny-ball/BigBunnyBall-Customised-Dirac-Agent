// HUD layer: canvas2d effects (sparks, speed lines) plus GSAP micro-motion. Everything is
// opt-in: it only runs in the HUD theme, never under reduced motion, and it idles when idle.

import { $ } from "./util.js"
import { createBackdrop } from "./hud-gl.js"

const ACCENT = "#ffc400"

function createFx(canvas) {
	const ctx = canvas?.getContext("2d")
	if (!ctx) return null
	let width = 0
	let height = 0
	let frame = 0
	let last = 0
	const sparks = []
	const lines = []

	function resize() {
		const dpr = Math.min(2, window.devicePixelRatio || 1)
		width = canvas.clientWidth || window.innerWidth
		height = canvas.clientHeight || window.innerHeight
		canvas.width = Math.round(width * dpr)
		canvas.height = Math.round(height * dpr)
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
	}

	function schedule() {
		if (!frame) frame = requestAnimationFrame(tick)
	}

	function tick(now) {
		frame = 0
		const delta = last ? Math.min(48, now - last) / 1000 : 0.016
		last = now
		ctx.clearRect(0, 0, width, height)

		for (let index = lines.length - 1; index >= 0; index--) {
			const line = lines[index]
			line.life -= delta
			if (line.life <= 0) {
				lines.splice(index, 1)
				continue
			}
			line.x += line.speed * delta
			ctx.globalAlpha = Math.min(1, (line.life / line.max) * 1.6) * 0.5
			ctx.fillStyle = line.color
			const skew = line.height * 0.7
			ctx.beginPath()
			ctx.moveTo(line.x, line.y)
			ctx.lineTo(line.x + line.length, line.y)
			ctx.lineTo(line.x + line.length - skew, line.y + line.height)
			ctx.lineTo(line.x - skew, line.y + line.height)
			ctx.closePath()
			ctx.fill()
		}

		for (let index = sparks.length - 1; index >= 0; index--) {
			const spark = sparks[index]
			spark.life -= delta
			if (spark.life <= 0) {
				sparks.splice(index, 1)
				continue
			}
			spark.vy += 520 * delta
			spark.x += spark.vx * delta
			spark.y += spark.vy * delta
			ctx.globalAlpha = Math.max(0, spark.life / spark.max)
			ctx.fillStyle = spark.color
			ctx.fillRect(spark.x, spark.y, spark.size, spark.size)
		}

		ctx.globalAlpha = 1
		if (sparks.length || lines.length) schedule()
		else last = 0
	}

	resize()

	return {
		resize,
		burst(x, y, color = ACCENT, count = 14) {
			for (let index = 0; index < count; index++) {
				const angle = Math.random() * Math.PI * 2
				const speed = 120 + Math.random() * 320
				sparks.push({
					x,
					y,
					vx: Math.cos(angle) * speed,
					vy: Math.sin(angle) * speed - 120,
					size: 2 + Math.random() * 3,
					life: 0.35 + Math.random() * 0.35,
					max: 0.7,
					color,
				})
			}
			schedule()
		},
		sweep(color = ACCENT) {
			for (let index = 0; index < 7; index++) {
				lines.push({
					x: -420 - Math.random() * 320,
					y: height * (0.12 + Math.random() * 0.76),
					length: 220 + Math.random() * 320,
					height: 2 + Math.random() * 4,
					speed: 2400 + Math.random() * 1600,
					life: 0.55 + Math.random() * 0.25,
					max: 0.8,
					color,
				})
			}
			schedule()
		},
		clear() {
			sparks.length = 0
			lines.length = 0
			if (frame) cancelAnimationFrame(frame)
			frame = 0
			last = 0
			ctx.clearRect(0, 0, width, height)
		},
	}
}

export function initHud() {
	const root = document.documentElement
	const gsap = globalThis.gsap ?? null
	const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
	const backdrop = reduced ? null : createBackdrop($("#hud-backdrop"))
	const fx = reduced ? null : createFx($("#hud-fx"))
	let theme = root.dataset.theme === "hud" ? "hud" : "zed"
	let active = theme === "hud" && !reduced

	function apply() {
		backdrop?.setActive(active)
		if (!active) fx?.clear()
	}

	window.addEventListener("resize", () => {
		backdrop?.resize()
		fx?.resize()
	})
	document.addEventListener("visibilitychange", () => backdrop?.setPaused(document.hidden))
	apply()

	return {
		get active() {
			return active
		},
		setTheme(next) {
			theme = next === "hud" ? "hud" : "zed"
			active = theme === "hud" && !reduced
			apply()
		},
		burst(x, y, color, count) {
			if (active) fx?.burst(x, y, color, count)
		},
		sweep(color) {
			if (!active) return
			fx?.sweep(color)
			backdrop?.pulse()
		},
		pulse() {
			if (active) backdrop?.pulse()
		},
		press(element) {
			if (!gsap || !element) return
			gsap.fromTo(element, { scale: 0.94 }, { scale: 1, duration: 0.22, ease: "expo.out", overwrite: true })
		},
		toast(node) {
			if (!gsap || !node) return
			gsap.fromTo(node, { x: 26, opacity: 0.4 }, { x: 0, opacity: 1, duration: 0.26, ease: "expo.out", overwrite: true })
		},
	}
}
