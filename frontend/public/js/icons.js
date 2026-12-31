// Inline SVG icon set (one 24px grid, one stroke weight), authored marks, plus the vendored
// Datapack file icons.

const NS = "http://www.w3.org/2000/svg"

const ICONS = {
	sidebar: "M4 4h16v16H4z M9 4v16",
	history: "M4 12a8 8 0 1 0 2.6-5.9 M4 4v5h5 M12 8v4l3 2",
	expand: "M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5",
	collapse: "M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5",
	code: "M8 7l-5 5 5 5 M16 7l5 5-5 5",
	folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
	folderOpen: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3z M3 10h18l-2 8H5z",
	folderPlus: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 11v6 M9 14h6",
	search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4.2-4.2",
	plus: "M12 5v14 M5 12h14",
	grid: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
	layers: "M12 3l9 5-9 5-9-5z M3 13l9 5 9-5",
	hammer: "M4 20L14.1 9.9 M13.4 3.6L20.5 10.6L17.6 13.5L10.6 6.4Z",
	user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c1.5-4 5-6 8-6s6.5 2 8 6",
	more: "M6 12m-1.1 0a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0 M12 12m-1.1 0a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0 M18 12m-1.1 0a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0",
	refresh: "M20 12a8 8 0 1 1-2.6-5.9 M20 4v5h-5",
	close: "M6 6l12 12 M18 6L6 18",
	chevronRight: "M9 6l6 6-6 6",
	chevronDown: "M6 9l6 6 6-6",
	chevronUp: "M6 15l6-6 6 6",
	send: "M21 3L10 14 M21 3l-7 18-4-7-7-4z",
	stop: "M7 7h10v10H7z",
	paperclip: "M20 11.5l-8.5 8.5a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8",
	sliders: "M4 7h9 M17 7h3 M4 12h3 M11 12h9 M4 17h11 M19 17h1 M13 5v4 M7 10v4 M15 15v4",
	sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4",
	terminal: "M5 7l5 5-5 5 M12 17h7",
	file: "M6 3h8l4 4v14H6z M14 3v4h4",
	fileCode: "M6 3h8l4 4v14H6z M14 3v4h4 M10 12l-2 2 2 2 M13 12l2 2-2 2",
	filePlus: "M6 3h8l4 4v14H6z M14 3v4h4 M12 11v6 M9 14h6",
	edit: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
	eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
	check: "M5 12.5l4.5 4.5L19 7.5",
	circle: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z",
	dot: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
	alert: "M12 4l9 16H3z M12 10v4 M12 17m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0",
	info: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 11v5 M12 8m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0",
	clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 8v4l3 2",
	sparkle: "M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
	bolt: "M13 3L5 14h6l-1 7 8-11h-6z",
	star: "M12 4l2.4 5 5.6.8-4 3.9.9 5.6L12 16.6 7.1 19.3l.9-5.6-4-3.9 5.6-.8z",
	rule: "M6 3h9l4 4v14H6z M9 12h7 M9 16h7 M9 8h3",
	copy: "M8 8h11v11H8z M5 16V5h11",
	trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13",
	archive: "M3 7h18v4H3z M5 11v9h14v-9 M10 15h4",
	link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
	play: "M8 5l11 7-11 7z",
	target: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 2v2 M12 20v2 M2 12h2 M20 12h2",
	globe: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M4 12h16 M12 4c2.4 2.4 2.4 13.6 0 16 M12 4c-2.4 2.4-2.4 13.6 0 16",
	at: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8",
	slash: "M15 4L9 20",
	command: "M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z",
	brain: "M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8A3 3 0 0 0 8 18a3 3 0 0 0 4 2.6V4.4A3 3 0 0 0 9 4z M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8A3 3 0 0 1 16 18a3 3 0 0 1-4 2.6",
	quote: "M8 7H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h3z M8 7v7a3 3 0 0 1-3 3 M19 7h-3a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h3z M19 7v7a3 3 0 0 1-3 3",
	list: "M9 6h11 M9 12h11 M9 18h11 M4 6m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0 M4 12m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0 M4 18m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0",
	hash: "M5 9h14 M5 15h14 M10 4L8 20 M16 4l-2 16",
	image: "M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5",
	git: "M7 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z M7 8v8 M17 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4z M17 16v4 M7 12c0 2 2 3 6 3",
	spark: "M12 2l1.6 5.4L19 9l-5.4 1.6L12 16l-1.6-5.4L5 9l5.4-1.6z M5 17l.8 2.2L8 20l-2.2.8L5 23l-.8-2.2L2 20l2.2-.8z",
}

/** Build an inline SVG icon element. */
export function icon(name, className) {
	const svg = document.createElementNS(NS, "svg")
	svg.setAttribute("viewBox", "0 0 24 24")
	svg.setAttribute("aria-hidden", "true")
	svg.setAttribute("class", className ? `icon ${className}` : "icon")
	const path = document.createElementNS(NS, "path")
	path.setAttribute("d", ICONS[name] ?? ICONS.dot)
	svg.append(path)
	return svg
}

export function hasIcon(name) {
	return name in ICONS
}

/** Replace an element's content with an icon (keeps the element's own attributes). */
export function setIcon(element, name, className) {
	if (!element) return
	element.replaceChildren(icon(name, className))
}

// ---------------------------------------------------------------- authored marks

function svgRoot(viewBox, className) {
	const svg = document.createElementNS(NS, "svg")
	svg.setAttribute("viewBox", viewBox)
	svg.setAttribute("aria-hidden", "true")
	svg.setAttribute("class", className ? `icon ${className}` : "icon")
	return svg
}

function path(d, attrs = {}) {
	const node = document.createElementNS(NS, "path")
	node.setAttribute("d", d)
	for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
	return node
}

/** The Dirac mark: a chamfered plate with a bolt cut into it. */
export function brandMark() {
	const svg = svgRoot("0 0 24 24", "brand-mark-svg")
	svg.append(
		path("M6 2h10l4 4v16H6z", { fill: "var(--edge)", stroke: "none" }),
		path("M16 2v4h4", { fill: "none", stroke: "var(--accent)", "stroke-width": "1.6", "stroke-linejoin": "round" }),
		path("M13.6 6.4L8.4 13.4h3.3l-1 4.6 5.2-7h-3.3z", { fill: "var(--accent)", stroke: "none" }),
	)
	return svg
}

/** Empty-state plate: a comic panel with a burst and a bolt. */
export function emptyArt() {
	const svg = svgRoot("0 0 120 80", "empty-art")
	svg.append(
		path("M6 10h96l12 12v48H6z", { fill: "var(--bg-2)", stroke: "var(--line-2)", "stroke-width": "1.5" }),
		path("M102 10v12h12", { fill: "none", stroke: "var(--line-2)", "stroke-width": "1.5", "stroke-linejoin": "round" }),
		path("M20 22h40 M20 32h56 M20 42h30", { fill: "none", stroke: "var(--line)", "stroke-width": "3", "stroke-linecap": "round" }),
		path("M84 26l4 9 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z", { fill: "var(--accent)", stroke: "none" }),
		path("M84 44l-9 14h6l-2 10 9-14h-6z", { fill: "var(--bg-1)", stroke: "none", opacity: "0.9" }),
	)
	return svg
}

// ---------------------------------------------------------------- file icons

const ICON_BASE = "./vendor/icons/datapack/"
let manifest = null
let manifestPromise = null

function basename(path) {
	return String(path).split("/").pop()
}

function toUrl(path) {
	return path ? `${ICON_BASE}${encodeURIComponent(basename(path))}` : null
}

export async function loadFileIcons() {
	if (manifest) return manifest
	manifestPromise ??= fetch(`${ICON_BASE}manifest.json`)
		.then((response) => (response.ok ? response.json() : null))
		.then((data) => {
			manifest = data ?? { fileIcons: {}, fileSuffixes: {}, fileStems: {}, namedDirectoryIcons: {}, directoryIcons: {} }
			return manifest
		})
		.catch(() => {
			manifest = { fileIcons: {}, fileSuffixes: {}, fileStems: {}, namedDirectoryIcons: {}, directoryIcons: {} }
			return manifest
		})
	return manifestPromise
}

function iconPath(key) {
	const entry = manifest?.fileIcons?.[key]
	return toUrl(entry?.path)
}

/** Resolve the icon URL for a file or directory name, or null when the theme has none. */
export function fileIconUrl(name, { dir = false, expanded = false } = {}) {
	if (!manifest) return null
	const lower = String(name ?? "").toLowerCase()
	if (dir) {
		const named = manifest.namedDirectoryIcons?.[lower]
		const state = expanded ? "expanded" : "collapsed"
		return toUrl(named?.[state] ?? manifest.directoryIcons?.[state])
	}
	// The icon set has no entry for some module extensions; fall back to their base language.
	const suffix = lower.includes(".") ? lower.split(".").pop() : ""
	const alias = { mjs: "js", cjs: "js", mts: "ts", cts: "ts" }[suffix] ?? suffix
	const key = manifest.fileStems?.[lower] ?? manifest.fileSuffixes?.[alias] ?? "generic_file"
	return iconPath(key) ?? iconPath("generic_file")
}

/** An <img> for the themed icon, falling back to a drawn glyph when the theme has none. */
export function fileIcon(name, options = {}) {
	const url = fileIconUrl(name, options)
	if (!url) return icon(options.dir ? "folder" : "file", options.className ?? "tree-icon")
	const img = document.createElement("img")
	img.className = options.className ?? "tree-icon"
	img.alt = ""
	img.decoding = "async"
	img.loading = "lazy"
	img.src = url
	return img
}
