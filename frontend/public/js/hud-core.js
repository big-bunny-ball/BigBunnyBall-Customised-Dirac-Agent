// Core: a cel-shaded reactor with an inverted-hull ink outline, drawn into its own canvas inside
// the stage slot. Click it to power it up; it also hums while the agent is busy.
import * as THREE from "../vendor/three/three.module.min.js"

const vertexShader = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
void main() {
	vNormal = normalize(normalMatrix * normal);
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	vView = normalize(-mv.xyz);
	gl_Position = projectionMatrix * mv;
}
`

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uShade;
uniform vec3 uRim;
uniform float uEnergy;
varying vec3 vNormal;
varying vec3 vView;
void main() {
	vec3 n = normalize(vNormal);
	vec3 v = normalize(vView);
	float l = dot(n, normalize(vec3(0.45, 0.8, 0.55)));
	float band = step(0.12, l) * 0.5 + step(0.58, l) * 0.5;
	vec3 col = mix(uShade, uColor, band);
	vec2 g = gl_FragCoord.xy * 0.24;
	float dots = step(length(fract(g) - 0.5), 0.26) * (1.0 - band);
	col = mix(col, uShade * 0.55, dots * 0.65);
	float rim = step(0.74, 1.0 - dot(n, v));
	col = mix(col, uRim, rim);
	col += uRim * uEnergy * 0.3;
	gl_FragColor = vec4(col, 1.0);
}
`

function readVar(name, fallback) {
	const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
	return value || fallback
}

export function createCore(container) {
	if (!container) return null

	const canvas = document.createElement("canvas")
	canvas.className = "core-canvas"
	container.prepend(canvas)

	THREE.ColorManagement.enabled = false
	let renderer = null
	try {
		renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" })
	} catch {
		canvas.remove()
		return null
	}
	renderer.outputColorSpace = THREE.LinearSRGBColorSpace
	renderer.setClearColor(0x000000, 0)

	const uniforms = {
		uColor: { value: new THREE.Color("#d9ff3a") },
		uShade: { value: new THREE.Color("#1c2348") },
		uRim: { value: new THREE.Color("#f4f0e4") },
		uEnergy: { value: 0 },
	}

	const toon = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader })
	const ink = new THREE.MeshBasicMaterial({ color: 0x03050b, side: THREE.BackSide })

	const scene = new THREE.Scene()
	const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60)
	camera.position.set(0, 0.2, 9.2)

	const group = new THREE.Group()
	scene.add(group)

	// The ink shell is a slightly fatter copy of the same shape, drawn inside-out.
	function addWithInk(geometry, inkGeometry) {
		const mesh = new THREE.Mesh(geometry, toon)
		mesh.add(new THREE.Mesh(inkGeometry, ink))
		group.add(mesh)
		return mesh
	}

	const body = addWithInk(new THREE.IcosahedronGeometry(1.15, 1), new THREE.IcosahedronGeometry(1.24, 1))
	const ringA = addWithInk(new THREE.TorusGeometry(1.9, 0.07, 8, 64), new THREE.TorusGeometry(1.9, 0.13, 8, 64))
	const ringB = addWithInk(new THREE.TorusGeometry(2.25, 0.05, 8, 64), new THREE.TorusGeometry(2.25, 0.11, 8, 64))
	ringB.rotation.x = Math.PI / 2.4
	const satellites = []
	for (let index = 0; index < 6; index++) {
		satellites.push(addWithInk(new THREE.BoxGeometry(0.24, 0.24, 0.24), new THREE.BoxGeometry(0.34, 0.34, 0.34)))
	}

	let energy = 0
	let punch = 0
	let busy = false
	let active = false
	let paused = false
	let frame = 0
	let last = 0
	let lastWidth = 0
	let lastHeight = 0
	let lastRatio = 0

	// Reallocating the drawing buffer clears it, so only touch it when the box really changed.
	function resize() {
		const width = container.clientWidth
		const height = container.clientHeight
		if (width < 8 || height < 8) return false
		const ratio = Math.min(window.devicePixelRatio || 1, 2)
		if (width === lastWidth && height === lastHeight && ratio === lastRatio) return true
		lastWidth = width
		lastHeight = height
		lastRatio = ratio
		renderer.setPixelRatio(ratio)
		renderer.setSize(width, height, false)
		camera.aspect = width / height
		camera.updateProjectionMatrix()
		return true
	}

	function draw(now) {
		const delta = last ? Math.min(64, now - last) / 1000 : 0.016
		last = now
		const target = busy ? 0.32 : 0
		energy += (target - energy) * Math.min(1, delta * (busy ? 3 : 1.4))
		punch += (0 - punch) * Math.min(1, delta * 6)
		uniforms.uEnergy.value = energy

		const spin = 0.35 + energy * 2.4
		body.rotation.y += delta * spin
		body.rotation.x += delta * spin * 0.4
		ringA.rotation.z += delta * (0.6 + energy * 3)
		ringB.rotation.y -= delta * (0.45 + energy * 2.4)
		for (let index = 0; index < satellites.length; index++) {
			const angle = now * 0.0006 * (1 + energy * 3) + (index * Math.PI * 2) / satellites.length
			satellites[index].position.set(Math.cos(angle) * 2.5, Math.sin(angle * 1.3) * 0.6, Math.sin(angle) * 2.5)
			satellites[index].rotation.set(angle, angle * 0.7, 0)
		}
		group.scale.setScalar(1 + punch * 0.18 + Math.sin(now * 0.0016) * 0.02)
		renderer.render(scene, camera)
	}

	function tick(now) {
		frame = 0
		if (!active || paused) return
		if (resize()) draw(now)
		schedule()
	}

	function schedule() {
		if (!frame && active && !paused) frame = requestAnimationFrame(tick)
	}

	function onPointerDown(event) {
		if (!active) return
		const rect = container.getBoundingClientRect()
		if (rect.width < 8) return
		const cx = rect.left + rect.width / 2
		const cy = rect.top + rect.height / 2
		const reach = Math.min(rect.width, rect.height) * 0.45
		if (Math.hypot(event.clientX - cx, event.clientY - cy) > reach) return
		energy = 1
		punch = 1
		schedule()
		window.dispatchEvent(new CustomEvent("hud:core", { detail: { x: cx, y: cy } }))
	}

	window.addEventListener("pointerdown", onPointerDown, { passive: true })
	resize()

	return {
		resize,
		setBusy(value) {
			busy = Boolean(value)
			schedule()
		},
		setActive(value) {
			const next = Boolean(value)
			if (next === active) return
			active = next
			if (active) {
				last = 0
				resize()
				schedule()
			} else {
				renderer.clear()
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
		setColors() {
			uniforms.uColor.value.set(readVar("--accent", "#d9ff3a"))
			uniforms.uShade.value.set(readVar("--ink-4", "#1c2348"))
			uniforms.uRim.value.set(readVar("--paper", "#f4f0e4"))
		},
	}
}
