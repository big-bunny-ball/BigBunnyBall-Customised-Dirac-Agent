// Canvas 2D effects, drawn only for real events: a skin switch, the core powering up, a shake,
// a send, the end of a turn. There is no pointer trail and no click burst on every press, because
// motion belongs to the controls themselves. Nothing runs when there is nothing to draw.

function readVar(name, fallback) {
	const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
	return value || fallback
}

export function createFx(canvas) {
	if (!canvas) return null
	const ctx = canvas.getContext("2d")
	if (!ctx) return null

	let width = 0
	let height = 0
	let dpr = 1
	let frame = 0
	let last = 0
	let accent = "#d9ff3a"
	let hot = "#ff3d2e"
	let ink = "#03050b"
	const bursts = []

	function setColors() {
		accent = readVar("--accent", "#d9ff3a")
		hot = readVar("--hot", "#ff3d2e")
		ink = readVar("--edge", "#03050b")
	}

	function resize() {
		dpr = Math.min(window.devicePixelRatio || 1, 2)
		width = window.innerWidth
		height = window.innerHeight
		canvas.width = Math.round(width * dpr)
		canvas.height = Math.round(height * dpr)
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		setColors()
	}

	function draw(now) {
		const delta = last ? Math.min(64, now - last) / 1000 : 0.016
		last = now
		ctx.clearRect(0, 0, width, height)
		if (!bursts.length) return

		for (let index = bursts.length - 1; index >= 0; index--) {
			const burst = bursts[index]
			burst.t += delta
			const life = burst.t / burst.life
			if (life >= 1) {
				bursts.splice(index, 1)
				continue
			}
			const fade = 1 - life

			if (burst.sweep) {
				// Speed lines crossing the window once, for the end of a turn.
				const y = burst.y + (burst.dir * life * height) / 1.5
				ctx.strokeStyle = burst.color
				ctx.globalAlpha = fade * 0.7
				ctx.lineWidth = 2
				for (let line = 0; line < 9; line++) {
					const yy = y + (line - 4) * 34
					const x = ((line * 197) % width) - 120
					ctx.beginPath()
					ctx.moveTo(x, yy)
					ctx.lineTo(x + 220 * fade, yy)
					ctx.stroke()
				}
				ctx.globalAlpha = 1
				continue
			}

			const reach = burst.from + life * burst.reach

			if (burst.ring) {
				// One thin ring, for the core.
				ctx.strokeStyle = burst.color
				ctx.globalAlpha = fade
				ctx.lineWidth = 2
				ctx.beginPath()
				ctx.arc(burst.x, burst.y, reach, 0, Math.PI * 2)
				ctx.stroke()
				ctx.globalAlpha = 1
				continue
			}

			// Halftone puff: a few dots that shrink as they travel.
			for (let dot = 0; dot < burst.count; dot++) {
				const angle = (dot / burst.count) * Math.PI * 2 + burst.seed
				const distance = reach * (0.55 + ((dot * 37) % 10) / 22)
				const radius = fade * (1.5 + ((dot * 13) % 3))
				ctx.fillStyle = dot % 3 === 0 ? ink : burst.color
				ctx.globalAlpha = fade * 0.9
				ctx.beginPath()
				ctx.arc(burst.x + Math.cos(angle) * distance, burst.y + Math.sin(angle) * distance, radius, 0, Math.PI * 2)
				ctx.fill()
			}
			ctx.globalAlpha = 1
		}
	}

	function tick(now) {
		frame = 0
		draw(now)
		if (bursts.length) schedule()
	}

	function schedule() {
		if (!frame) frame = requestAnimationFrame(tick)
	}

	function push(burst) {
		bursts.push(burst)
		last = 0
		schedule()
	}

	resize()

	return {
		resize,
		setColors,
		burst(x, y, color, count = 10) {
			push({ x, y, color: color || accent, count: Math.min(count, 12), t: 0, life: 0.42, from: 10, reach: 30, seed: Math.random() * 6.28 })
		},
		sweep() {
			push({ sweep: true, y: 0, dir: 1, t: 0, life: 0.44, color: readVar("--paper", "#f4f0e4") })
		},
		ring(x, y) {
			push({ ring: true, x, y, color: hot, t: 0, life: 0.5, from: 18, reach: 64 })
		},
		clear() {
			bursts.length = 0
			ctx.clearRect(0, 0, width, height)
		},
	}
}
