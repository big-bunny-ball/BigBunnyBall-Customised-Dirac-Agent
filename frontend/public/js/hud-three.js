// Backdrop: one full-screen shader quad, kept deliberately quiet. Ink gradient, a halftone screen
// that only wakes up around the pointer, and a ring on real events. It idles when the pointer
// stops and never runs under reduced motion.
import * as THREE from "../vendor/three/three.module.min.js"

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const fragmentShader = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec2 uRes;
uniform vec2 uPointer;
uniform vec2 uOrigin;
uniform float uPulse;
uniform float uEnergy;
uniform vec3 uInk;
uniform vec3 uPanel;
uniform vec3 uAccent;
uniform vec3 uHot;
varying vec2 vUv;

void main() {
	vec2 uv = vUv;
	float aspect = uRes.x / max(uRes.y, 1.0);
	vec2 p = vec2(uv.x * aspect, uv.y);
	vec2 focus = vec2(uPointer.x * aspect, uPointer.y);

	vec3 col = mix(uInk, uPanel, smoothstep(0.0, 1.0, uv.y));

	// Halftone screen: dots only exist near the pointer and drift slowly.
	vec2 grid = vec2(p.x * 0.92 - p.y * 0.38, p.x * 0.38 + p.y * 0.92) * 46.0 + vec2(uTime * 0.35, 0.0);
	vec2 cell = fract(grid) - 0.5;
	float dist = length((p - focus) * vec2(1.0, 1.15));
	float radius = clamp(0.34 - dist * 0.42, 0.0, 0.34);
	float dots = smoothstep(radius, radius - 0.07, length(cell));
	col += uAccent * dots * (0.07 + uEnergy * 0.16) * smoothstep(1.0, 0.1, dist);

	// Event ring.
	float centre = length((uv - uOrigin) * vec2(aspect, 1.0));
	float pring = smoothstep(0.02, 0.0, abs(centre - uPulse * 1.4));
	col += uHot * pring * (1.0 - uPulse) * 0.45;

	float vig = smoothstep(1.25, 0.35, length((uv - vec2(0.5)) * vec2(1.05, 1.2)));
	col *= mix(0.62, 1.0, vig);

	gl_FragColor = vec4(col, 1.0);
}
`

function readVar(name, fallback) {
	const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
	return value || fallback
}

export function createBackdrop(canvas) {
	if (!canvas) return null

	let renderer = null
	try {
		renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "low-power" })
	} catch {
		return null
	}
	renderer.setClearColor(0x101010, 1)

	const uniforms = {
		uTime: { value: 0 },
		uRes: { value: new THREE.Vector2(1, 1) },
		uPointer: { value: new THREE.Vector2(0.72, 0.34) },
		uOrigin: { value: new THREE.Vector2(0.5, 0.5) },
		uPulse: { value: 1 },
		uEnergy: { value: 0 },
		uInk: { value: new THREE.Color("#101010") },
		uPanel: { value: new THREE.Color("#161616") },
		uAccent: { value: new THREE.Color("#d9ff3a") },
		uHot: { value: new THREE.Color("#ff3d2e") },
	}

	const scene = new THREE.Scene()
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
	scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false })))

	const pointerTarget = new THREE.Vector2(0.72, 0.34)
	let active = false
	let paused = false
	let frame = 0
	let last = 0
	let lastInput = 0
	let skip = 0

	function resize() {
		const width = canvas.clientWidth || window.innerWidth
		const height = canvas.clientHeight || window.innerHeight
		renderer.setPixelRatio(1)
		renderer.setSize(width, height, false)
		uniforms.uRes.value.set(width, height)
		if (active && !paused) draw(performance.now())
	}

	function draw(now) {
		const delta = last ? Math.min(64, now - last) / 1000 : 0.016
		last = now
		uniforms.uTime.value += delta
		uniforms.uPointer.value.lerp(pointerTarget, Math.min(1, delta * 6))
		uniforms.uEnergy.value += (0 - uniforms.uEnergy.value) * Math.min(1, delta * 1.6)
		if (uniforms.uPulse.value < 1) uniforms.uPulse.value = Math.min(1, uniforms.uPulse.value + delta * 1.15)
		renderer.render(scene, camera)
	}

	function tick(now) {
		frame = 0
		if (!active || paused) return
		// Nothing to animate when the pointer is still: drop to a slow shimmer.
		if (now - lastInput > 2500) {
			if (++skip % 4 !== 0) {
				schedule()
				return
			}
		} else {
			skip = 0
		}
		draw(now)
		schedule()
	}

	function schedule() {
		if (!frame && active && !paused) frame = requestAnimationFrame(tick)
	}

	function onPointer(event) {
		pointerTarget.set(event.clientX / Math.max(1, window.innerWidth), 1 - event.clientY / Math.max(1, window.innerHeight))
		lastInput = performance.now()
	}

	window.addEventListener("pointermove", onPointer, { passive: true })
	resize()

	return {
		resize,
		setActive(value) {
			const next = Boolean(value)
			if (next === active) return
			active = next
			if (active) {
				last = 0
				lastInput = performance.now()
				resize()
				schedule()
			}
		},
		setPaused(value) {
			const next = Boolean(value)
			if (next === paused) return
			paused = next
			if (!paused) {
				last = 0
				schedule()
			}
		},
		pulse(x, y) {
			if (typeof x === "number" && typeof y === "number") {
				uniforms.uOrigin.value.set(x / Math.max(1, window.innerWidth), 1 - y / Math.max(1, window.innerHeight))
			} else {
				uniforms.uOrigin.value.copy(pointerTarget)
			}
			uniforms.uPulse.value = 0
			uniforms.uEnergy.value = 1
			lastInput = performance.now()
			schedule()
		},
		setColors() {
			uniforms.uInk.value.set(readVar("--ink", "#101010"))
			uniforms.uPanel.value.set(readVar("--ink-2", "#161616"))
			uniforms.uAccent.value.set(readVar("--accent", "#d9ff3a"))
			uniforms.uHot.value.set(readVar("--hot", "#ff3d2e"))
			renderer.setClearColor(new THREE.Color(readVar("--ink", "#101010")), 1)
			if (active && !paused) draw(performance.now())
		},
	}
}
