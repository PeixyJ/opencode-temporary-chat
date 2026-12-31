import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rmdir, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "@opencode/plugin"

const marker = "opencode-temporary-chat"
const policy = JSON.stringify({
  permissions: [{ action: "*", resource: "*", effect: "deny" }],
}) + "\n"

// Desktop requires an existing location even for an unsent native draft.
// This directory ships with the plugin and never holds per-chat data.
export const draftDirectory = fileURLToPath(new URL("./Temporary-Chat", import.meta.url))

export function workspaceRoot(value: unknown, home = homedir()) {
  if (value === undefined) return join(home, "Documents", "OpenCode-Temporary-Chat")
  if (typeof value !== "string" || !value.trim()) throw new Error("Invalid workspace directory")
  const path = value.trim()
  if (path.startsWith("~/")) return join(home, path.slice(2))
  if (!isAbsolute(path)) throw new Error("Workspace directory must be absolute")
  return resolve(path)
}

export function draftLocation(value: unknown) {
  workspaceRoot(value) // Reject an invalid option before the user starts typing.
  return { directory: draftDirectory }
}

function timestamp(now: Date) {
  const two = (n: number) => String(n).padStart(2, "0")
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("")
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("")
  return `${day}-${time}`
}

export async function createWorkspace(value: unknown, now = new Date(), sessionID = "") {
  const root = workspaceRoot(value)
  await mkdir(root, { recursive: true, mode: 0o700 })
  // mkdtemp atomically reserves a unique directory, even across windows.
  const directory = await mkdtemp(join(root, `${timestamp(now)}-`))
  const config = join(directory, ".opencode")
  await mkdir(config, { mode: 0o700 })
  await writeFile(join(config, "opencode.json"), policy, { flag: "wx", mode: 0o600 })
  await writeFile(join(config, marker), sessionID, { flag: "wx", mode: 0o600 })
  return directory
}

type Sessions = {
  get(input: { sessionID: string }): Promise<{ location: { directory: string } }>
  move(input: { sessionID: string; directory: string }): Promise<void>
}

// The prompt hook runs before the native session starts its model request.
// Two rapid sends can both arrive from the draft location, even if the first
// move just finished. Recheck the location and share any move still in flight.
export function firstPrompt(sessions: Sessions, root: unknown) {
  const pending = new Map<string, Promise<void>>()
  async function start(sessionID: string) {
    const session = await sessions.get({ sessionID })
    if (session.location.directory !== draftDirectory) return
    const directory = await createWorkspace(root, new Date(), sessionID)
    await sessions.move({ sessionID, directory })
  }
  return async ({ sessionID, prompt }: {
    sessionID: string
    prompt: { text: string; files?: unknown[]; skills?: unknown[]; agents?: unknown[] }
  }) => {
    if (!prompt.text.trim() && !prompt.files?.length && !prompt.skills?.length && !prompt.agents?.length) return
    let move = pending.get(sessionID)
    if (!move) {
      move = start(sessionID).finally(() => pending.delete(sessionID))
      pending.set(sessionID, move)
    }
    await move
  }
}

// A saved conversation keeps its original behavior after the root is changed.
// A similarly named ordinary folder is never sufficient to enable chat mode.
export async function isChatWorkspace(directory: string) {
  if (!/^\d{8}-\d{6}-[A-Za-z0-9]{6}$/.test(basename(directory))) return false
  const file = await lstat(join(directory, ".opencode", marker)).catch(() => undefined)
  return file?.isFile() ?? false
}

type ChatSessions = Pick<Plugin.Context["session"], "get" | "list" | "move" | "wait">

// Desktop can still show the draft location after the first move. Always use
// the session's server-side location, never a path supplied by the window.
export async function chatDirectory(sessions: ChatSessions, sessionID: string) {
  const session = await sessions.get({ sessionID })
  if (session.time?.archived != null) return ""
  const directory = session.location.directory
  if (!await isChatWorkspace(directory)) return ""
  if (!(await lstat(directory)).isDirectory() || !(await lstat(join(directory, ".opencode"))).isDirectory()) return ""
  const owner = await readFile(join(directory, ".opencode", marker), "utf8")
  // Versions through 2.1 wrote an empty marker.
  return owner === sessionID || owner === "" ? directory : ""
}

async function unchanged(directory: string, sessionID: string) {
  const config = join(directory, ".opencode")
  const settings = join(config, "opencode.json")
  const owner = join(config, marker)
  if (!(await lstat(directory)).isDirectory() || !(await lstat(config)).isDirectory()) return false
  if ((await readdir(directory)).length !== 1 || (await readdir(config)).length !== 2) return false
  if (!(await lstat(settings)).isFile() || !(await lstat(owner)).isFile()) return false
  const id = await readFile(owner, "utf8")
  return (id === sessionID || id === "") && await readFile(settings, "utf8") === policy
}

async function inUse(sessions: ChatSessions, directory: string, except?: string) {
  for (const archived of [false, true]) {
    const page = await sessions.list({ directory, archived, limit: 2 })
    // A cursor is returned even for the last row. Two different session IDs
    // are enough to prove that this workspace is shared.
    if (page.data.some(row => row.id !== except)) return true
  }
  return false
}

export async function discardWorkspace(
  sessions: ChatSessions, root: unknown, sessionID: string, expected: string, signal: AbortSignal,
) {
  if (signal.aborted || !expected || await chatDirectory(sessions, sessionID) !== expected) return "changed"
  // A running turn can queue moves. Wait for it and re-check the location
  // before moving the transcript away from the directory we intend to remove.
  await sessions.wait({ sessionID })
  const directory = await chatDirectory(sessions, sessionID)
  if (signal.aborted || directory !== expected) return "changed"
  if (directory !== join(await realpath(workspaceRoot(root)), basename(directory))) return "changed"
  if (!await unchanged(directory, sessionID)) return "modified"
  if (await inUse(sessions, directory, sessionID)) return "shared"
  if (signal.aborted) return "changed"
  await sessions.move({ sessionID, directory: draftDirectory })
  const moved = await sessions.get({ sessionID })
  if (moved.time?.archived != null || moved.location.directory !== draftDirectory || await inUse(sessions, directory)) return "changed"
  if (!await unchanged(directory, sessionID)) return "modified"
  if (signal.aborted) return "changed"

  // Never recursively remove a workspace. A file added during cleanup must survive.
  const config = join(directory, ".opencode")
  await unlink(join(config, marker))
  await unlink(join(config, "opencode.json"))
  await rmdir(config)
  await rmdir(directory)
  return "deleted"
}
