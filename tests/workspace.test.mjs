import test from "node:test"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { createWorkspace, draftDirectory, draftLocation, firstPrompt, isChatWorkspace, workspaceRoot } from "../server/workspace.ts"

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), "opencode-chat-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test("root uses the home directory and accepts an explicit path, never the active project", async t => {
  const home = await sandbox(t)
  assert.equal(workspaceRoot(undefined, home), join(home, "Documents", "OpenCode-Temporary-Chat"))
  assert.equal(workspaceRoot("~/我的 对话", home), join(home, "我的 对话"))
  assert.equal(workspaceRoot(home), home)
  for (const invalid of [null, 42, "", " ", ".", "../temp", "workspace"]) {
    assert.throws(() => workspaceRoot(invalid, home))
  }
})

test("opening drafts and empty submissions do not create the root or any folders", async t => {
  const home = await sandbox(t)
  const root = workspaceRoot(undefined, home)
  const first = draftLocation(root)
  assert.equal(first.directory, draftDirectory)
  assert.deepEqual(draftLocation(root), first)
  const config = JSON.parse(await readFile(join(first.directory, "opencode.json"), "utf8"))
  assert.deepEqual(config.permissions, [{ action: "*", resource: "*", effect: "deny" }])
  const send = firstPrompt({ get: assert.fail, move: assert.fail }, root)
  for (const text of ["", " \t \n", "　"]) await send({ sessionID: "unused", prompt: { text } })
  assert.deepEqual(await readdir(home), [])
})

test("first send creates one folder per session, including simultaneous sends and reopened history", async t => {
  const root = join(await sandbox(t), "OpenCode-Temporary-Chat")
  const locations = new Map([["a", draftDirectory], ["b", draftDirectory], ["regular", root]])
  const sessions = {
    get: async ({ sessionID }) => ({ location: { directory: locations.get(sessionID) } }),
    move: async ({ sessionID, directory }) => {
      assert.equal(await isChatWorkspace(directory), true)
      locations.set(sessionID, directory)
    },
  }
  const send = firstPrompt(sessions, root)
  const msg = { sessionID: "a", prompt: { text: "Hello" } }
  await Promise.all([send(msg), send(msg), send(msg)])
  const first = locations.get("a")
  assert.notEqual(first, draftDirectory)
  assert.equal(dirname(first), root)
  await send({ ...msg, prompt: { text: "Follow up" } })
  await firstPrompt(sessions, root)(msg)
  await send({ ...msg, sessionID: "regular" })
  assert.equal(locations.get("regular"), root)
  assert.equal(locations.get("a"), first)
  assert.deepEqual(await readdir(root), [basename(first)])
  await send({ sessionID: "b", prompt: { text: "", files: [{ uri: "file:///example.png" }] } })
  assert.notEqual(locations.get("b"), first)
  assert.equal((await readdir(root)).length, 2)
})

test("same-second requests in multiple windows create independent, persistent folders", async t => {
  const root = join(await sandbox(t), "聊天 目录", "新空间")
  const now = new Date(2026, 0, 3, 9, 8, 7)
  const folders = await Promise.all(Array.from({ length: 12 }, () => createWorkspace(root, now)))
  assert.equal(new Set(folders).size, folders.length)
  for (const folder of folders) {
    assert.equal(dirname(folder), root)
    assert.match(basename(folder), /^20260103-090807-[A-Za-z0-9]{6}$/)
    assert.equal(await isChatWorkspace(folder), true)
    const config = JSON.parse(await readFile(join(folder, ".opencode", "opencode.json"), "utf8"))
    assert.deepEqual(config, { permissions: [{ action: "*", resource: "*", effect: "deny" }] })
  }
})

test("ordinary folders and their settings are left alone, even if the name matches", async t => {
  const root = await sandbox(t)
  const ordinary = join(root, "20261230-171500-ABC123")
  await mkdir(join(ordinary, ".opencode"), { recursive: true })
  const file = join(ordinary, ".opencode", "opencode.json")
  await writeFile(file, "{}")
  await createWorkspace(root)
  assert.equal(await isChatWorkspace(ordinary), false)
  assert.equal(await isChatWorkspace(root), false)
  assert.equal(await readFile(file, "utf8"), "{}")
})

test("an unusable root fails without falling back to the active directory", async t => {
  const file = join(await sandbox(t), "not-a-folder")
  await writeFile(file, "keep me")
  await assert.rejects(createWorkspace(file))
  assert.equal(await readFile(file, "utf8"), "keep me")
})
