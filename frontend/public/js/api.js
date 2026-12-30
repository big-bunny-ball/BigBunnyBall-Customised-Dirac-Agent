// Thin HTTP + SSE client for the frontend server.

async function request(method, pathname, body) {
	const response = await fetch(pathname, {
		method,
		headers: body === undefined ? {} : { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	const text = await response.text()
	let json = null
	try {
		json = text ? JSON.parse(text) : null
	} catch {
		json = null
	}
	if (!response.ok) throw new Error(json?.error ?? text ?? response.statusText)
	return json
}

export const api = {
	get: (pathname) => request("GET", pathname),
	post: (pathname, body = {}) => request("POST", pathname, body),
	delete: (pathname, body = {}) => request("DELETE", pathname, body),
	getText: async (pathname) => {
		const response = await fetch(pathname)
		const text = await response.text()
		if (!response.ok) throw new Error(text || response.statusText)
		return text
	},
}

/** Connect to the server event stream; auto-reconnects. Returns a close function. */
export function connectEvents(onEvent, onStatus) {
	let source = null
	let closed = false

	const connect = () => {
		if (closed) return
		source = new EventSource("/api/events")
		source.onopen = () => onStatus?.(true)
		source.onmessage = (event) => {
			try {
				onEvent(JSON.parse(event.data))
			} catch (error) {
				console.error("event handler failed", error)
			}
		}
		source.onerror = () => {
			onStatus?.(false)
			source?.close()
			if (!closed) setTimeout(connect, 1500)
		}
	}

	connect()
	return () => {
		closed = true
		source?.close()
	}
}
