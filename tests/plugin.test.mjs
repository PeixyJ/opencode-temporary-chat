import assert from "node:assert/strict"
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import plugin from "../server/index.ts"
import { draftDirectory } from "../server/workspace.ts"

// OpenCode instantiates a new server plugin for each location. Keep only the
// session's directory across instances, as on a restart.
async function load(location, root, session) {
  const hooks = new Map()
  let rpc
  const dispose = await plugin.setup({
    location: { directory: location },
    options: { directory: root },
    rpc: {
      async register(definition, handlers) {
        assert.equal(definition.id, plugin.id)
        assert.deepEqual(Object.keys(definition.methods).sort(), ["discard", "draft", "inspect"])
        assert.deepEqual(Object.keys(handlers).sort(), Object.keys(definition.methods).sort())
        rpc = handlers
        return { dispose: async () => { rpc = undefined } }
      },
    },
    session: {
      async hook(name, handler) {
        hooks.set(name, handler)
        return { dispose: async () => hooks.delete(name) }
      },
      async get({ sessionID }) {
        assert.equal(sessionID, session.id)
        return { location: { directory: session.directory } }
      },
      async list({ directory, archived }) {
        return { data: !archived && directory === session.directory ? [session] : [] }
      },
      async wait({ sessionID }) {
        assert.equal(sessionID, session.id)
      },
      async move({ sessionID, directory }) {
        assert.equal(sessionID, session.id)
        session.directory = directory
      },
    },
  })
  return {
    hooks,
    rpc,
    async close() {
      await dispose()
      assert.equal(hooks.size, 0)
      assert.equal(rpc, undefined)
    },
  }
}

function checkChatOnly(hooks) {
  for (const name of ["context", "generate", "compaction"]) {
    const request = { tools: { read: {}, shell: {}, browser: {} } }
    hooks.get(name)(request)
    assert.deepEqual(request.tools, {})
  }
}

test("ordinary projects expose the draft command without changing model requests", async () => {
  const ordinary = await load(tmpdir(), join(tmpdir(), "my-chats"))
  assert.equal(ordinary.hooks.size, 0)
  assert.deepEqual(await ordinary.rpc.draft({}), { directory: draftDirectory })
  await ordinary.close()
})

test("the desktop RPC handlers inspect and discard only the chosen chat from a regular project", async t => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "chat-rpc-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const session = { id: "rpc-example", directory: draftDirectory }
  const project = await load(tmpdir(), root, session)
  const draft = await load(draftDirectory, root, session)
  const input = { sessionID: session.id }
  const request = { signal: new AbortController().signal }
  assert.deepEqual(await project.rpc.inspect(input), { directory: "" })
  await draft.hooks.get("prompt")({ ...input, prompt: { text: "First message" } })
  const expected = session.directory
  assert.deepEqual(await project.rpc.inspect(input), { directory: expected })
  assert.deepEqual(await project.rpc.discard({ ...input, expected: root }, request), { status: "changed" })
  assert.deepEqual(await project.rpc.discard({ ...input, expected }, request), { status: "deleted" })
  assert.equal(session.directory, draftDirectory)
  assert.deepEqual(await project.rpc.inspect(input), { directory: "" })
  assert.deepEqual(await readdir(root), [])
  assert.equal(project.hooks.size, 0)
  await project.close()
  await draft.close()
})

test("a restored conversation retains its location and tool rules after changing the default root", async t => {
  const base = await mkdtemp(join(tmpdir(), "opencode-plugin-test-"))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, "chats")
  const session = { id: "example", directory: draftDirectory }
  const draft = await load(draftDirectory, root, session)
  checkChatOnly(draft.hooks)
  assert.deepEqual(await readdir(base), [])
  await draft.hooks.get("prompt")({ sessionID: session.id, prompt: { text: "First message" } })
  await draft.close()

  const [folder] = await readdir(root)
  assert.equal(session.directory, join(root, folder))
  const restored = await load(session.directory, join(base, "new-root"), session)
  assert.equal(restored.hooks.has("prompt"), false)
  checkChatOnly(restored.hooks)
  assert.deepEqual(await readdir(base), ["chats"])
  assert.deepEqual(await readdir(root), [folder])
  await restored.close()
})
