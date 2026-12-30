// Reveal queue: streamed text arrives in bursts, so it is revealed at a readable pace
// (a typewriter) that speeds up the further behind it falls. One rAF loop for every stream.

export function createRevealQueue({ intervalMs = 45 } = {}) {
	const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
	const streams = new Map()
	let frame = 0
	let lastTime = 0

	function schedule() {
		if (!frame) frame = requestAnimationFrame(step)
	}

	function step(now) {
		frame = 0
		const delta = lastTime ? Math.min(64, now - lastTime) : 16
		lastTime = now
		let active = false

		for (const stream of streams.values()) {
			const backlog = stream.text.length - stream.shown
			if (backlog <= 0) {
				if (!stream.done) {
					stream.done = true
					stream.onUpdate(stream.text, true)
				}
				continue
			}
			active = true
			const perMs = 1.1 + backlog / 90
			stream.carry += perMs * delta
			const take = Math.max(1, Math.floor(stream.carry))
			stream.carry -= take
			stream.shown = Math.min(stream.text.length, stream.shown + take)
			const finished = stream.shown >= stream.text.length
			if (finished || now - stream.lastRender >= intervalMs) {
				stream.lastRender = now
				stream.onUpdate(stream.text.slice(0, stream.shown), finished)
			}
		}

		if (active) {
			schedule()
			return
		}
		lastTime = 0
		for (const [id, stream] of streams) if (stream.done) streams.delete(id)
	}

	return {
		/** Set (or extend) the full text of a stream; it is revealed from where it left off. */
		push(id, text, onUpdate) {
			if (reduced) {
				onUpdate(text, true)
				return
			}
			const existing = streams.get(id)
			if (existing) {
				existing.text = text
				existing.done = false
				schedule()
				return
			}
			streams.set(id, { text, shown: 0, carry: 0, done: false, lastRender: 0, onUpdate })
			schedule()
		},
		/** Reveal everything immediately (turn finished, or the user asked for it). */
		flush(id) {
			const stream = streams.get(id)
			if (!stream) return
			stream.shown = stream.text.length
			stream.done = true
			streams.delete(id)
			stream.onUpdate(stream.text, true)
		},
		flushAll() {
			for (const id of [...streams.keys()]) this.flush(id)
		},
		has(id) {
			return streams.has(id)
		},
		clear() {
			streams.clear()
			if (frame) cancelAnimationFrame(frame)
			frame = 0
			lastTime = 0
		},
	}
}
