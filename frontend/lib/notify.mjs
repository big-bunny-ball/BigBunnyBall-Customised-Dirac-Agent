// Native Windows toast when a turn completes. No dependencies: PowerShell and WinRT raise it,
// and a stable AppUserModelId gives the toast its own identity instead of borrowing the name of
// whatever process happens to raise it.

import { spawn } from "node:child_process"

const APP_USER_MODEL_ID = "BunnyBallDirac.TurnNotifications"
const APP_DISPLAY_NAME = "BunnyBall-DIRAC"
const TITLE = "BunnyBall-DIRAC"
const MESSAGE = "BunnyBall-DIRAC has completed the turn."

const BS = String.fromCharCode(92)
const TOAST_SCRIPT = `
$ErrorActionPreference = 'Stop'
$appId = '{app_id}'
$key = 'HKCU:' + '${BS}Software${BS}Classes${BS}AppUserModelId' + '${BS}' + $appId
if (-not (Test-Path $key)) {
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name DisplayName -Value '{app_name}'
}
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime]
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('{payload}')
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
`

function escapeXml(value) {
	return String(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;")
}

export function toastXml(title = TITLE, message = MESSAGE) {
	return `<toast><visual><binding template="ToastGeneric"><text>${escapeXml(title)}</text><text>${escapeXml(message)}</text></binding></visual></toast>`
}

export function buildPowerShellCommand(title = TITLE, message = MESSAGE) {
	const payload = toastXml(title, message).replace(/'/g, "''")
	const script = TOAST_SCRIPT.replace("{app_id}", APP_USER_MODEL_ID)
		.replace("{app_name}", APP_DISPLAY_NAME.replace(/'/g, "''"))
		.replace("{payload}", payload)
	const encoded = Buffer.from(script, "utf16le").toString("base64")
	return ["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded]
}

export function notificationsSupported() {
	return process.platform === "win32" && process.env.FRONTEND_NOTIFICATIONS !== "0"
}

/** Raise the toast. Never throws: a failed notification must not disturb the session. */
export function showTurnToast({ title = TITLE, message = MESSAGE, log = () => {} } = {}) {
	if (!notificationsSupported()) return false
	try {
		const [command, ...args] = buildPowerShellCommand(title, message)
		const child = spawn(command, args, { windowsHide: true, stdio: "ignore" })
		child.on("error", (error) => log(`[notify] ${error.message}`))
		child.on("exit", (code) => {
			if (code !== 0) log(`[notify] toast exited with ${code}`)
		})
		return true
	} catch (error) {
		log(`[notify] ${error?.message ?? error}`)
		return false
	}
}
