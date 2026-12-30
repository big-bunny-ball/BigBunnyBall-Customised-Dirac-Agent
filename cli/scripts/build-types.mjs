// Emit the public declarations and copy them into dist, without relying on shell utilities so the
// build works on Windows as well as on Unix. Declaration errors are reported but do not fail the
// build, matching the previous `tsc ... || true` behaviour.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dist = path.join(root, "dist")
const types = path.join(dist, "types", "cli", "src")

const npx = process.platform === "win32" ? "npx.cmd" : "npx"
const tsc = spawnSync(npx, ["tsc", "-p", "tsconfig.lib.json"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" })
if (tsc.status !== 0) {
	console.warn(`tsc reported problems while emitting declarations (exit ${tsc.status}); continuing.`)
}

const copies = [
	[path.join(types, "exports.d.ts"), path.join(dist, "lib.d.ts")],
	[path.join(types, "agent", "DiracAgent.d.ts"), path.join(dist, "agent", "DiracAgent.d.ts")],
	[path.join(types, "agent", "DiracSessionEmitter.d.ts"), path.join(dist, "agent", "DiracSessionEmitter.d.ts")],
	[path.join(types, "agent", "public-types.d.ts"), path.join(dist, "agent", "public-types.d.ts")],
]

for (const [from, to] of copies) {
	if (!fs.existsSync(from)) {
		console.warn(`missing declaration: ${path.relative(root, from)}`)
		continue
	}
	fs.mkdirSync(path.dirname(to), { recursive: true })
	fs.copyFileSync(from, to)
}

fs.rmSync(path.join(dist, "types"), { recursive: true, force: true })
console.log("declarations copied to dist")
