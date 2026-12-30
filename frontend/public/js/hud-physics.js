// Toolbox: a Matter.js chip bin drawn with canvas 2D. Grab and throw the chips, shake the bin,
// or cut gravity. It only steps while the stage is visible.

const CHIPS = [
	"read_file",
	"search_files",
	"edit_file",
	"execute_command",
	"inspect_ast",
	"write_to_file",
	"browser_action",
	"use_skill",
	"condense",
	"respond",
	"subagents",
	"send_message",
	"mcp_call",
	"shared_journal",
]

const TONES = [
	{ fill: "accent", text: "text" },
	{ fill: "paper", text: "text" },
	{ fill: "ink", text: "paper" },
	{ fill: "cool", text: "text" },
	{ fill: "hot", text: "paper" },
]

const LABEL_FONT = '800 15px "Barlow Condensed", "Barlow", sans-serif'
const STEP = 1000 / 60

function readVar(name, fallback) {
	const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
	return value || fallback
}

function readColors() {
	return {
		paper: readVar("--paper", "#f4f0e4"),
		ink: readVar("--edge", "#03050b"),
		text: readVar("--paper-ink", "#0a0d1a"),
		accent: readVar("--accent", "#d9ff3a"),
		hot: readVar("--hot", "#ff3d2e"),
		cool: readVar("--cool", "#2fd6ff"),
	}
}

function roundRect(ctx, x, y, w, h, r) {
	ctx.beginPath()
	ctx.moveTo(x + r, y)
	ctx.lineTo(x + w - r, y)
	ctx.arcTo(x + w, y, x + w, y + r, r)
	ctx.lineTo(x + w, y + h - r)
	ctx.arcTo(x + w, y + h, x + w - r, y + h, r)
	ctx.lineTo(x + r, y + h)
	ctx.arcTo(x, y + h, x, y + h - r, r)
	ctx.lineTo(x, y + r)
	ctx.arcTo(x, y, x + r, y, r)
	ctx.closePath()
}

export function createBin(container, { onPick } = {}) {
	const Matter = globalThis.Matter
	if (!container || !Matter) return null
	const { Engine, Bodies, Body, Composite, Constraint, Query } = Matter

	const canvas = document.createElement("canvas")
	canvas.className = "bin-canvas"
	canvas.style.touchAction = "none"
	container.prepend(canvas)
	const ctx = canvas.getContext("2d")
	if (!ctx) return null

	let width = 0
	let height = 0
	let dpr = 1
	let engine = null
	let walls = []
	let chips = []
	let drag = null
	let zeroG = false
	let paused = true
	let frame = 0
	let last = 0
	let accumulator = 0
	let still = 0
	let grid = null
	let colors = readColors()

	function measure(label) {
		ctx.font = LABEL_FONT
		const text = ctx.measureText(label.toUpperCase()).width
		return { w: Math.ceil(text + 24), h: 28 }
	}

	function buildGrid() {
		const off = document.createElement("canvas")
		off.width = Math.max(1, Math.round(width * dpr))
		off.height = Math.max(1, Math.round(height * dpr))
		const g = off.getContext("2d")
		g.setTransform(dpr, 0, 0, dpr, 0, 0)
		g.fillStyle = "rgba(3, 5, 11, 0.18)"
		for (let y = 14; y < height; y += 18) {
			for (let x = 14; x < width; x += 18) {
				g.beginPath()
				g.arc(x, y, 1.1, 0, Math.PI * 2)
				g.fill()
			}
		}
		return off
	}

	function buildWalls() {
		const t = 120
		walls = [
			Bodies.rectangle(width / 2, height - 4 + t / 2, width + t * 2, t, { isStatic: true }),
			Bodies.rectangle(width / 2, -t / 2 - 120, width + t * 2, t, { isStatic: true }),
			Bodies.rectangle(-t / 2 + 4, height / 2, t, height * 2, { isStatic: true }),
			Bodies.rectangle(width + t / 2 - 4, height / 2, t, height * 2, { isStatic: true }),
		]
	}

	function makeChip(label, index, x, y) {
		const size = measure(label)
		const body = Bodies.rectangle(x, y, size.w, size.h, {
			chamfer: { radius: 4 },
			restitution: 0.42,
			friction: 0.35,
			frictionAir: 0.012,
			density: 0.0016,
			angle: (Math.random() - 0.5) * 0.6,
		})
		body.chip = { label, w: size.w, h: size.h, tone: TONES[index % TONES.length] }
		return body
	}

	function drop() {
		if (!engine) return
		if (drag) {
			Composite.remove(engine.world, drag.joint)
			drag = null
		}
		Composite.remove(engine.world, chips)
		const cols = Math.max(1, Math.floor((width - 16) / 170))
		const rows = Math.max(1, Math.floor((height + 90) / 34))
		const count = Math.min(CHIPS.length, cols * rows)
		chips = CHIPS.slice(0, count).map((label, index) => {
			const { w } = measure(label)
			const cell = (width - 16) / cols
			const x = 8 + cell * (index % cols) + cell / 2 + (Math.random() - 0.5) * 18
			const y = -100 + Math.floor(index / cols) * 34 + Math.random() * 8
			const clamped = Math.min(width - w / 2 - 6, Math.max(w / 2 + 6, x))
			return makeChip(label, index, clamped, y)
		})
		Composite.add(engine.world, chips)
	}

	function build() {
		engine = Engine.create()
		engine.gravity.y = zeroG ? 0 : 1.1
		buildWalls()
		Composite.add(engine.world, walls)
		drop()
	}

	function resize() {
		const w = container.clientWidth
		const h = container.clientHeight
		if (w < 40 || h < 40) return false
		dpr = Math.min(window.devicePixelRatio || 1, 2)
		if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
			canvas.width = Math.round(w * dpr)
			canvas.height = Math.round(h * dpr)
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		grid = null
		if (!engine) {
			width = w
			height = h
			build()
		} else if (w !== width || h !== height) {
			width = w
			height = h
			Composite.remove(engine.world, walls)
			buildWalls()
			Composite.add(engine.world, walls)
			for (const chip of chips) {
				if (chip.position.x > width || chip.position.y > height || chip.position.x < 0) {
					Body.setPosition(chip, { x: width / 2, y: Math.min(height / 2, 60) })
					Body.setVelocity(chip, { x: 0, y: 0 })
				}
			}
		}
		draw()
		wake()
		return true
	}

	function drawChip(chip) {
		const { label, w, h, tone } = chip.chip
		const held = drag?.body === chip
		ctx.save()
		ctx.translate(chip.position.x, chip.position.y)
		ctx.rotate(chip.angle)
		const lift = held ? 3 : 0
		ctx.fillStyle = colors.ink
		roundRect(ctx, -w / 2 + 3 - lift, -h / 2 + 3 - lift, w, h, 4)
		ctx.fill()
		ctx.fillStyle = colors[tone.fill]
		roundRect(ctx, -w / 2, -h / 2, w, h, 4)
		ctx.fill()
		ctx.lineWidth = 2
		ctx.strokeStyle = colors.ink
		ctx.stroke()
		ctx.fillStyle = colors[tone.text]
		ctx.font = LABEL_FONT
		ctx.textAlign = "center"
		ctx.textBaseline = "middle"
		ctx.fillText(label.toUpperCase(), 0, 1)
		ctx.restore()
	}

	function draw() {
		if (!width || !height) return
		ctx.clearRect(0, 0, width, height)
		if (!grid) grid = buildGrid()
		ctx.drawImage(grid, 0, 0, width, height)
		for (const chip of chips) drawChip(chip)
	}

	function schedule() {
		if (!frame && !paused && engine) frame = requestAnimationFrame(tick)
	}

	// Any interaction wakes the simulation; it goes back to sleep when the chips settle.
	function wake() {
		still = 0
		last = 0
		schedule()
	}

	function tick(now) {
		frame = 0
		if (paused || !engine) return
		accumulator += last ? Math.min(64, now - last) : STEP
		last = now
		let steps = 0
		while (accumulator >= STEP && steps < 4) {
			Engine.update(engine, STEP)
			accumulator -= STEP
			steps++
		}
		if (steps === 4) accumulator = 0
		for (const chip of chips) {
			const half = chip.chip.w / 2
			if (chip.position.y > height + 120 || chip.position.y < -420 || chip.position.x < -160 || chip.position.x > width + 160) {
				Body.setPosition(chip, { x: width / 2, y: 40 })
				Body.setVelocity(chip, { x: 0, y: 0 })
			} else if (chip.position.x < half + 4) {
				Body.setPosition(chip, { x: half + 4, y: chip.position.y })
			} else if (chip.position.x > width - half - 4) {
				Body.setPosition(chip, { x: width - half - 4, y: chip.position.y })
			}
		}
		draw()
		if (drag) {
			still = 0
		} else {
			const moving = chips.some((chip) => chip.speed > 0.06 || Math.abs(chip.angularSpeed) > 0.008)
			still = moving ? 0 : still + 1
		}
		if (still < 24) schedule()
	}

	function localPoint(event) {
		const rect = canvas.getBoundingClientRect()
		return { x: event.clientX - rect.left, y: event.clientY - rect.top }
	}

	function onPointerDown(event) {
		if (!engine || event.button > 0) return
		const point = localPoint(event)
		const hit = Query.point(chips, point)[0]
		if (!hit) return
		canvas.setPointerCapture?.(event.pointerId)
		const joint = Constraint.create({
			pointA: { x: point.x, y: point.y },
			bodyB: hit,
			pointB: { x: point.x - hit.position.x, y: point.y - hit.position.y },
			stiffness: 0.16,
			damping: 0.12,
			length: 0,
		})
		drag = { body: hit, joint, startedAt: performance.now(), clientX: event.clientX, clientY: event.clientY }
		Composite.add(engine.world, joint)
		canvas.style.cursor = "grabbing"
		wake()
		event.preventDefault()
	}

	function onPointerMove(event) {
		if (!engine) return
		const point = localPoint(event)
		if (drag) {
			drag.joint.pointA.x = point.x
			drag.joint.pointA.y = point.y
			schedule()
			return
		}
		canvas.style.cursor = Query.point(chips, point).length ? "grab" : "default"
	}

	function onPointerUp(event) {
		if (!drag) return
		const label = drag.body.chip.label
		const quick = performance.now() - drag.startedAt < 500
		const still = Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 5
		Composite.remove(engine.world, drag.joint)
		drag = null
		if (quick && still) onPick?.(label)
		canvas.style.cursor = "grab"
		canvas.releasePointerCapture?.(event.pointerId)
		wake()
	}

	function shake() {
		for (const chip of chips) {
			Body.setVelocity(chip, { x: (Math.random() - 0.5) * 26, y: -10 - Math.random() * 20 })
			Body.setAngularVelocity(chip, (Math.random() - 0.5) * 0.5)
		}
		wake()
	}

	function toggleZeroG() {
		zeroG = !zeroG
		if (engine) engine.gravity.y = zeroG ? 0 : 1.1
		if (zeroG) {
			for (const chip of chips) {
				Body.setVelocity(chip, { x: (Math.random() - 0.5) * 7, y: (Math.random() - 0.5) * 7 })
				Body.setAngularVelocity(chip, (Math.random() - 0.5) * 0.08)
			}
		}
		wake()
		return zeroG
	}

	canvas.addEventListener("pointerdown", onPointerDown)
	canvas.addEventListener("pointermove", onPointerMove)
	canvas.addEventListener("pointerup", onPointerUp)
	canvas.addEventListener("pointercancel", onPointerUp)

	// Fonts land after first paint: re-measure the chips so the labels fit their plates.
	document.fonts?.ready?.then(() => {
		if (!drag && engine && width) {
			drop()
			wake()
		}
	})

	return {
		resize,
		shake,
		reset() {
			drop()
			wake()
		},
		toggleZeroG,
		refresh() {
			colors = readColors()
			draw()
		},
		setPaused(value) {
			const next = Boolean(value)
			if (next === paused) return
			paused = next
			if (paused) {
				if (frame) cancelAnimationFrame(frame)
				frame = 0
				last = 0
				accumulator = 0
				return
			}
			resize()
			wake()
		},
	}
}
