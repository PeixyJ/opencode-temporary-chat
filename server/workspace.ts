import { lstat, mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const marker = "opencode-temporary-chat"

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

export async function createWorkspace(value: unknown, now = new Date()) {
  const root = workspaceRoot(value)
  await mkdir(root, { recursive: true, mode: 0o700 })
  // mkdtemp atomically reserves a unique directory, even across windows.
  const directory = await mkdtemp(join(root, `${timestamp(now)}-`))
  const config = join(directory, ".opencode")
  await mkdir(config, { mode: 0o700 })
  await writeFile(join(config, "opencode.json"), JSON.stringify({
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
  }) + "\n", { flag: "wx", mode: 0o600 })
  await writeFile(join(config, marker), "", { flag: "wx", mode: 0o600 })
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
    const directory = await createWorkspace(root)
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
