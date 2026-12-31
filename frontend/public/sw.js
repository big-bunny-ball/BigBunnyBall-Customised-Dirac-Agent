// Installability only: everything is fetched from the network, the API is never cached.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))
self.addEventListener("fetch", (event) => {
	const url = new URL(event.request.url)
	if (event.request.method !== "GET" || url.pathname.startsWith("/api/")) return
	event.respondWith(fetch(event.request))
})
