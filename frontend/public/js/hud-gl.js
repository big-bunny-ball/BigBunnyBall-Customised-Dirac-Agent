// Half-resolution WebGL backdrop for the HUD theme: drifting grid, diagonal halftone,
// a slow scan sweep and a pulse when a turn completes. Adaptive: it drops resolution,
// then stops entirely, if the frame budget is not met.

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
	vUv = aPos * 0.5 + 0.5;
	gl_Position = vec4(aPos, 0.0, 1.0);
}`

const FRAGMENT = `
precision mediump float;
uniform vec2 uRes;
uniform float uTime;
uniform float uPulse;
uniform vec3 uAccent;
varying vec2 vUv;

void main() {
	vec2 px = vUv * uRes;
	vec3 col = mix(vec3(0.016, 0.024, 0.045), vec3(0.042, 0.062, 0.110), vUv.y);

	vec2 g = px / 72.0 + vec2(uTime * 0.018, uTime * 0.011);
	vec2 gf = abs(fract(g) - 0.5);
	float line = smoothstep(0.488, 0.5, max(gf.x, gf.y));
	col += vec3(0.09, 0.15, 0.27) * line * 0.32;

	vec2 h = px / 15.0;
	h.x += h.y * 0.5;
	vec2 hf = fract(h) - 0.5;
	float dots = smoothstep(0.36, 0.24, length(hf));
	float wave = 0.5 + 0.5 * sin(uTime * 0.55 + (vUv.x + vUv.y) * 5.0);
	col += vec3(0.08, 0.12, 0.21) * dots * (0.07 + 0.09 * wave);

	float sweep = smoothstep(0.07, 0.0, abs(fract(uTime * 0.06) * 1.5 - 0.25 - vUv.x * 0.55 - vUv.y * 0.35));
	col += uAccent * sweep * 0.05;
	col += uAccent * uPulse * 0.06 * (1.0 - vUv.y);

	float vignette = smoothstep(1.3, 0.35, length(vUv - 0.5) * 1.55);
	col *= mix(0.55, 1.0, vignette);

	gl_FragColor = vec4(col, 1.0);
}`

function compile(gl, type, source) {
	const shader = gl.createShader(type)
	gl.shaderSource(shader, source)
	gl.compileShader(shader)
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		gl.deleteShader(shader)
		return null
	}
	return shader
}

export function createBackdrop(canvas) {
	if (!canvas) return null
	const gl = canvas.getContext("webgl", {
		alpha: false,
		antialias: false,
		depth: false,
		stencil: false,
		powerPreference: "low-power",
	})
	if (!gl) return null

	const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX)
	const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
	if (!vertex || !fragment) return null
	const program = gl.createProgram()
	gl.attachShader(program, vertex)
	gl.attachShader(program, fragment)
	gl.linkProgram(program)
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
	gl.useProgram(program)

	const buffer = gl.createBuffer()
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
	const aPos = gl.getAttribLocation(program, "aPos")
	gl.enableVertexAttribArray(aPos)
	gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

	const uRes = gl.getUniformLocation(program, "uRes")
	const uTime = gl.getUniformLocation(program, "uTime")
	const uPulse = gl.getUniformLocation(program, "uPulse")
	const uAccent = gl.getUniformLocation(program, "uAccent")
	gl.uniform3f(uAccent, 1.0, 0.77, 0.0)

	let scale = 0.5
	let width = 2
	let height = 2
	let frame = 0
	let started = performance.now()
	let active = false
	let paused = false
	let pulse = 0
	let last = 0
	let samples = 0
	let total = 0

	function resize() {
		const dpr = Math.min(2, window.devicePixelRatio || 1)
		width = Math.max(2, Math.round((canvas.clientWidth || window.innerWidth) * dpr * scale))
		height = Math.max(2, Math.round((canvas.clientHeight || window.innerHeight) * dpr * scale))
		canvas.width = width
		canvas.height = height
		gl.viewport(0, 0, width, height)
	}

	function draw(now) {
		frame = 0
		if (!active || paused) return
		pulse = Math.max(0, pulse - 0.02)
		gl.uniform2f(uRes, width, height)
		gl.uniform1f(uTime, (now - started) / 1000)
		gl.uniform1f(uPulse, pulse)
		gl.drawArrays(gl.TRIANGLES, 0, 3)

		if (last) {
			total += now - last
			samples++
			if (samples >= 60) {
				const average = total / samples
				total = 0
				samples = 0
				if (average > 30 && scale > 0.34) {
					scale = 0.33
					resize()
				} else if (average > 45) {
					active = false
					return
				}
			}
		}
		last = now
		frame = requestAnimationFrame(draw)
	}

	function schedule() {
		if (!frame && active && !paused) frame = requestAnimationFrame(draw)
	}

	return {
		resize() {
			resize()
			if (!active) {
				gl.uniform2f(uRes, width, height)
				gl.uniform1f(uTime, 0)
				gl.uniform1f(uPulse, 0)
				gl.drawArrays(gl.TRIANGLES, 0, 3)
			}
		},
		setActive(value) {
			active = Boolean(value)
			if (active) {
				resize()
				schedule()
			} else if (frame) {
				cancelAnimationFrame(frame)
				frame = 0
			}
		},
		setPaused(value) {
			paused = Boolean(value)
			if (paused && frame) {
				cancelAnimationFrame(frame)
				frame = 0
			}
			schedule()
		},
		pulse() {
			pulse = 1
		},
	}
}
