import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { chatDirectory, discardWorkspace, draftDirectory, firstPrompt } from "../server/workspace.ts"

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "chat-close-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessionID = "original"
  const state = { id: sessionID, location: { directory: draftDirectory } }
  const sessions = {
    async get(input) {
      assert.equal(input.sessionID, sessionID)
      return state
    },
    async wait() {},
    async move({ directory }) { state.location.directory = directory },
    async list({ directory }) {
      const data = directory === state.location.directory ? [state] : []
      return { data, cursor: { next: data.length ? "last-row" : null } }
    },
  }
  const send = firstPrompt(sessions, root)
  const message = () => send({ sessionID, prompt: { text: "hello" } })
  await message()
  const folder = state.location.directory
  const controller = new AbortController()
  const discard = (expected = folder) => discardWorkspace(sessions, root, sessionID, expected, controller.signal)
  return { root, folder, state, sessions, message, discard, sessionID, controller }
}

test("discard removes only the confirmed folder; a follow-up creates a new one for the same history", async t => {
  const { root, folder, state, sessions, message, discard, sessionID } = await fixture(t)
  assert.equal(await chatDirectory(sessions, sessionID), folder)
  assert.equal(await discard(), "deleted")
  assert.deepEqual(await readdir(root), [])
  assert.equal(state.location.directory, draftDirectory)
  assert.equal(await chatDirectory(sessions, sessionID), "")
  assert.equal(await discard(), "changed")
  await message()
  assert.notEqual(state.location.directory, folder)
  assert.equal(await chatDirectory(sessions, sessionID), state.location.directory)
  assert.equal(await discard(), "changed")
  assert.equal((await readdir(root)).length, 1)
})

test("a legacy empty marker works, but another session's marker does not", async t => {
  const { folder, discard, sessions, sessionID } = await fixture(t)
  const marker = join(folder, ".opencode", "opencode-temporary-chat")
  await writeFile(marker, "different-session")
  assert.equal(await chatDirectory(sessions, sessionID), "")
  assert.equal(await discard(), "changed")
  await writeFile(marker, "")
  assert.equal(await discard(), "deleted")
})

test("archiving before or during a close never offers or removes the folder", async t => {
  const { folder, state, sessions, sessionID, discard } = await fixture(t)
  state.time = { archived: Date.now() }
  assert.equal(await chatDirectory(sessions, sessionID), "")
  assert.equal(await discard(), "changed")
  state.time = {}
  assert.equal(await chatDirectory(sessions, sessionID), folder)
  sessions.wait = async () => { state.time.archived = Date.now() }
  assert.equal(await discard(), "changed")
  assert.equal(state.location.directory, folder)
  assert.deepEqual(await readdir(folder), [".opencode"])
})

test("never remove another directory, shared folders, or user files", async t => {
  const { root, folder, state, sessions, discard } = await fixture(t)
  assert.equal(await discard(root), "changed")
  assert.equal(await discard(draftDirectory), "changed")
  const list = sessions.list
  for (const shared of [false, true]) {
    sessions.list = async input => ({
      data: input.archived === shared ? [{ id: "other" }] : [], cursor: {},
    })
    assert.equal(await discard(), "shared")
  }
  sessions.list = list
  const extra = join(folder, "notes.txt")
  await writeFile(extra, "keep me")
  assert.equal(await discard(), "modified")
  assert.equal(await readFile(extra, "utf8"), "keep me")
  await rm(extra)
  const settings = join(folder, ".opencode", "opencode.json")
  await writeFile(settings, "{}")
  assert.equal(await discard(), "modified")
  assert.equal(await readFile(settings, "utf8"), "{}")
  assert.equal(state.location.directory, folder)
})

test("a symlink cannot substitute a different workspace or settings directory", async t => {
  const { folder, discard } = await fixture(t)
  const config = join(folder, ".opencode")
  for (const path of [config, folder]) {
    const moved = path + "-moved"
    await rename(path, moved)
    await symlink(moved, path, "junction")
    assert.equal(await discard(), "changed")
    await rm(path)
    await rename(moved, path)
  }
  assert.equal(await discard(), "deleted")
})

test("a move must finish before cleanup, even if the session was running when the tab closed", async t => {
  const { root, folder, sessions, state, discard } = await fixture(t)
  sessions.move = async () => {}
  assert.equal(await discard(), "changed")
  sessions.move = async () => { throw new Error("unavailable") }
  await assert.rejects(discard(), /unavailable/)
  sessions.wait = async () => { state.location.directory = draftDirectory }
  assert.equal(await discard(), "changed")
  assert.equal((await readdir(root)).length, 1)
  assert.deepEqual(await readdir(folder), [".opencode"])
})

test("a cancelled request or a changed workspace root leaves the folder in place", async t => {
  const { root, folder, sessions, sessionID, state, controller } = await fixture(t)
  const outside = join(folder, ".opencode")
  assert.equal(await discardWorkspace(sessions, outside, sessionID, folder, controller.signal), "changed")
  sessions.wait = async () => { controller.abort() }
  assert.equal(await discardWorkspace(sessions, root, sessionID, folder, controller.signal), "changed")
  assert.equal(state.location.directory, folder)
  assert.deepEqual(await readdir(folder), [".opencode"])
})

test("a file added while the session moves survives cleanup", async t => {
  const { folder, sessions, discard } = await fixture(t)
  const file = join(folder, "new.txt")
  const move = sessions.move
  sessions.move = async input => {
    await move(input)
    await writeFile(file, "saved by another app")
  }
  assert.equal(await discard(), "modified")
  assert.equal(await readFile(file, "utf8"), "saved by another app")
})

test("an abort during the history move preserves both workspace files", async t => {
  const { folder, sessions, controller, discard } = await fixture(t)
  const move = sessions.move
  sessions.move = async input => {
    await move(input)
    controller.abort()
  }
  assert.equal(await discard(), "changed")
  assert.deepEqual((await readdir(join(folder, ".opencode"))).sort(), ["opencode-temporary-chat", "opencode.json"])
})
