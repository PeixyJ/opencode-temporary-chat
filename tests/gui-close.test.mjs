import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate as settle } from "node:timers/promises"
import { watchChatClose } from "../gui/close.ts"

const directory = "/chats/20261230-170100-abcdef"
const draftDirectory = "/plugin/server/Temporary-Chat"
const ordinary = { id: "regular", kind: "session", server: "local", sessionId: "regular", directory: "/my-project" }
const chat = { ...ordinary, id: "a", sessionId: "a", title: "Alpha", directory, active: true }
const background = { ...chat, id: "b", sessionId: "b", title: "Beta", active: false }
const ui = {
  col: (_props, children) => children.flat(),
  row: (_props, children) => children,
  text: text => text,
  button: props => props,
  iconButton: props => props,
}

// Desktop applies tab mutations after the plugin callback. Simulate that
// boundary, including the Changed signal triggered by the plugin's own close.
async function windowWith(t, initial = [ordinary, chat], locations = { a: directory }, options = {}) {
  const log = []
  const state = { tabs: initial, locations, command: null, modal: null, ...options }
  const templates = new Map(initial.map(tab => [tab.sessionId, tab]))
  let spec
  let notify
  const replace = rows => {
    state.tabs = rows
    notify()
  }
  const remove = id => replace(state.tabs.filter(tab => tab.id !== id))
  const services = {
    Tabs: {
      List: () => state.tabs,
      Changed: { Connect(fn) { notify = fn } },
      Open({ sessionId, focus, server }) {
        assert.equal(server, "local")
        const original = templates.get(sessionId)
        const tab = { ...original, id: state.replacementId ?? original.id, active: focus }
        log.push(["open", sessionId, focus])
        if (state.rejectOpen) return null
        if (state.throwOpen) throw new Error("unavailable")
        queueMicrotask(() => replace([...state.tabs, tab]))
        return tab.id
      },
      Move(id, index) {
        queueMicrotask(() => {
          const rows = state.tabs.filter(tab => tab.id !== id)
          rows.splice(index - 1, 0, state.tabs.find(tab => tab.id === id))
          replace(rows)
        })
      },
      Close(id) {
        log.push(["close", id])
        if (!state.rejectClose) queueMicrotask(() => remove(id))
      },
    },
    Dialog: {
      AnyOpen: () => !!state.modal,
      IsOpen: id => !!state.modal && spec.id === id,
      Open(id, data) {
        assert.equal(id, spec.id)
        assert.equal(state.modal, null)
        if (state.rejectDialog) throw new Error("dialog")
        log.push(["ask", data.title])
        state.modal = { data, buttons: spec.render({}, { data }).filter(el => el.onPress) }
      },
      Close() {
        if (state.failDismiss) throw new Error("dismiss")
        state.modal = null
        if (state.notifyOnClose) spec.onDismiss()
      },
    },
    Layout: { RegionFocused: () => !!state.inPanel, Focus() {} },
    Commands: { Keybind: id => id === "tab.close" && state.rebound ? "⌘K" : "⌘W" },
    Composer: { Focus: () => log.push(["focus"]), Submitted: { Connect(fn) { state.submit = fn } } },
    Toast: {
      Error: title => log.push(["error", title]),
      Info: title => log.push(["info", title]),
      Success: title => log.push(["success", title]),
    },
    Server: {
      OnEvent(type, { server }) {
        assert.equal(type, "session.moved")
        assert.equal(server, "local")
        return { Connect(fn) { state.moved = (sessionID, directory) => fn({ data: { sessionID, location: { directory } } }) } }
      },
      async RpcAsync(plugin, method, input, options) {
        assert.equal(plugin, "opencode-temporary-chat")
        assert.equal(options.server, "local")
        if (method === "draft") return { ok: true, json: { output: { directory: draftDirectory } } }
        if (method === "inspect") {
          log.push(["inspect", input.sessionID])
          if (state.hold) await state.hold
          if (state.offline) return { ok: false }
          if (state.unavailable) {
            state.unavailable = false
            return { ok: false, json: { type: "rpc.unavailable" } }
          }
          return { ok: true, json: { output: { directory: locations[input.sessionID] ?? "" } } }
        }
        assert.equal(method, "discard")
        assert.equal(state.tabs.some(tab => tab.sessionId === input.sessionID), false)
        log.push(["discard", input.sessionID, input.expected])
        if (state.discardFailed) throw new Error("transport")
        return { ok: true, json: { output: { status: "deleted" } } }
      },
    },
  }
  globalThis.task = {
    spawn: fn => void fn(),
    wait: async delay => { if (delay) log.push(["wait", delay]) },
    delay: (_delay, fn) => { state.timeout = fn; return fn },
    cancel: fn => { if (state.timeout === fn) state.timeout = null },
  }
  t.after(() => { delete globalThis.task })
  watchChatClose({
    GetService: name => services[name],
    AddSlot(slot) { state.header = slot; return { Refresh() {} } },
    AddCommand(command) { state.command = command },
    AddDialog(dialog) { spec = dialog },
  }, ui)
  await settle()
  return Object.assign(state, {
    log, replace, remove,
    ids: () => state.tabs.map(tab => tab.id),
    events: name => log.filter(e => e[0] === name),
    key: () => state.command.run(),
    async dismiss() {
      assert.ok(state.modal)
      state.modal = null
      spec.onDismiss()
      await settle()
    },
    async click(key) {
      const btn = state.modal.buttons.find(button => button.key === key)
      btn.onPress()
      await settle()
    },
  })
}

test("the chat header asks before closing and ignores an old button after switching tabs", async t => {
  const w = await windowWith(t)
  assert.equal(w.header.at, "session.header")
  assert.equal(w.header.render({}, { sessionId: "regular" }), null)
  assert.equal(w.header.render({}, { sessionId: "a", server: "team" }), null)
  const button = w.header.render({}, { sessionId: "a" })
  assert.equal(button.text, "关闭临时聊天")
  button.onPress()
  await settle()
  assert.equal(w.modal.data.title, "Alpha")
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("open"), [])
  assert.deepEqual(w.events("close"), [])
  await w.dismiss()
  w.replace([{ ...ordinary, active: true }, { ...chat, active: false }])
  button.onPress()
  await settle()
  assert.equal(w.modal, null)
  assert.deepEqual(w.ids(), ["regular", "a"])
})

test("the native close shortcut waits for a decision, and dismissal returns to the same chat", async t => {
  const w = await windowWith(t)
  assert.equal(w.command.follows, "tab.close")
  assert.notEqual(w.key(), false)
  w.key()
  await settle()
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("open"), [])
  assert.deepEqual(w.events("close"), [])
  assert.deepEqual(w.events("discard"), [])
  assert.deepEqual(w.modal.buttons.filter(b => b.autofocus).map(b => b.key), ["keep"])
  await w.dismiss()
  assert.deepEqual(w.events("focus"), [["focus"]])
  assert.deepEqual(w.ids(), ["regular", "a"])
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), ["regular"])
  assert.equal(w.modal, null)
  assert.deepEqual(w.events("discard"), [])
  assert.deepEqual(w.events("close"), [["close", "a"]])
  assert.equal(w.events("ask").length, 2)
})

test("a title-bar close restores the original session and index before asking, including on repeated cancel", async t => {
  const w = await windowWith(t, [ordinary, chat, background])
  for (let i = 0; i < 2; i++) {
    w.remove("a")
    assert.equal(w.events("open").length, i + 1)
    await settle()
    assert.deepEqual(w.ids(), ["regular", "a", "b"])
    assert.equal(w.modal.data.title, "Alpha")
    assert.equal(w.modal.data.folder, "20261230-170100-abcdef")
    assert.deepEqual(w.events("close"), [])
    assert.deepEqual(w.events("discard"), [])
    await w.dismiss()
    assert.deepEqual(w.ids(), ["regular", "a", "b"])
  }
})

test("No closes exactly once before discarding only the verified workspace", async t => {
  const w = await windowWith(t, [chat])
  w.remove("a")
  await settle()
  assert.deepEqual(w.ids(), ["a"])
  await w.click("discard")
  assert.deepEqual(w.ids(), [])
  assert.equal(w.modal, null)
  assert.deepEqual(w.log.filter(e => ["open", "ask", "close", "discard"].includes(e[0])), [
    ["open", "a", true], ["ask", "Alpha"], ["close", "a"], ["discard", "a", directory],
  ])
})

test("a background close leaves the focused tab alone; bulk closes are confirmed in order", async t => {
  const other = directory.replace("abcdef", "ABCDEF")
  const w = await windowWith(t, [ordinary, chat, { ...background, directory: other }], { a: directory, b: other })
  w.remove("b")
  await settle()
  assert.deepEqual(w.events("open"), [["open", "b", false]])
  assert.equal(w.modal.data.title, "Beta")
  await w.dismiss()
  assert.equal(w.events("focus").length, 0)
  w.replace([ordinary])
  await settle()
  assert.deepEqual(w.ids(), ["regular", "a", "b"])
  assert.equal(w.modal.data.title, "Alpha")
  await w.click("keep")
  assert.equal(w.modal.data.title, "Beta")
  assert.deepEqual(w.ids(), ["regular", "b"])
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular"])
  assert.deepEqual(w.events("discard"), [["discard", "b", other]])
})

test("switching, reordering, renaming, drafts and remote or ordinary tabs do not prompt", async t => {
  const draft = { ...chat, id: "draft", kind: "draft", sessionId: undefined, directory: draftDirectory }
  const remote = { ...chat, id: "remote", server: "team" }
  const w = await windowWith(t, [ordinary, draft, remote])
  assert.equal(w.key(), false)
  w.replace([{ ...ordinary, active: true }, remote])
  assert.equal(w.key(), false)
  w.replace([{ ...ordinary, active: true }])
  w.replace([chat, ordinary])
  w.replace([ordinary, { ...chat, title: "Updated" }])
  w.inPanel = true
  assert.equal(w.key(), false)
  w.inPanel = false
  w.rebound = true
  assert.equal(w.key(), false)
  await settle()
  assert.equal(w.modal, null)
  assert.deepEqual(w.events("open"), [])
  assert.deepEqual(w.events("close"), [])
  assert.ok(w.events("inspect").every(e => e[1] === "a"))
})

test("an unmarked directory or history without a workspace is left to close normally", async t => {
  const w = await windowWith(t, [chat, { ...background, directory: draftDirectory }], {})
  w.remove("a")
  w.remove("b")
  await settle()
  assert.equal(w.modal, null)
  assert.deepEqual(w.ids(), [])
  assert.deepEqual(w.events("open"), [])
  assert.deepEqual(w.events("discard"), [])
})

test("failure to close a confirmed chat cannot trigger deletion or block the next dialog", async t => {
  const w = await windowWith(t)
  w.rejectClose = true
  w.key()
  await settle()
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("discard"), [])
  assert.equal(w.events("error").length, 1)
  w.rejectClose = false
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), ["regular"])
})

test("a shared workspace remains intact after closing only the selected tab", async t => {
  const w = await windowWith(t, [chat, background])
  w.key()
  await settle()
  await w.click("discard")
  assert.deepEqual(w.ids(), ["b"])
  assert.deepEqual(w.events("discard"), [])
  assert.equal(w.events("info").length, 1)
})

test("startup retries only unavailable read-only RPCs and still asks before a shortcut close", async t => {
  const w = await windowWith(t, [chat], { a: directory }, { unavailable: true })
  assert.deepEqual(w.events("inspect"), [["inspect", "a"], ["inspect", "a"]])
  assert.deepEqual(w.events("wait"), [["wait", 0.25]])
  assert.ok(w.header.render({}, { sessionId: "a" }))
  w.key()
  await settle()
  assert.equal(w.events("inspect").length, 2)
  assert.deepEqual(w.ids(), ["a"])
  await w.dismiss()
})

test("the header appears on the first send from history even if the tab title and draft path do not change", async t => {
  const draftChat = { ...chat, directory: draftDirectory }
  const w = await windowWith(t, [draftChat], {})
  assert.equal(w.header.render({}, { sessionId: "a" }), null)
  w.submit(draftChat)
  w.locations.a = directory
  w.moved("a", directory)
  await settle()
  w.header.render({}, { sessionId: "a", compact: true }).onPress()
  await settle()
  assert.equal(w.modal.data.folder, "20261230-170100-abcdef")
  w.replace([chat])
  await w.click("discard")
  assert.deepEqual(w.events("discard"), [["discard", "a", directory]])
})

for (const method of ["shortcut", "native ×"]) {
  test(`${method} keeps a just-submitted tab open through a slow first workspace move`, async t => {
    const sent = { ...chat, directory: draftDirectory }
    const w = await windowWith(t, [ordinary, sent], {})
    w.submit(sent)
    if (method === "shortcut") w.key()
    else w.remove("a")
    await settle()
    assert.deepEqual(w.ids(), ["regular", "a"])
    assert.deepEqual(w.events("close"), [])
    assert.equal(w.modal, null)
    w.locations.a = directory
    w.moved("a", directory)
    w.replace([ordinary, chat])
    await settle()
    assert.equal(w.timeout, null)
    assert.deepEqual(w.ids(), ["regular", "a"])
    assert.equal(w.modal.data.folder, directory.split("/").at(-1))
    await w.click("keep")
    assert.deepEqual(w.ids(), ["regular"])
    assert.equal(w.events("ask").length, 1)
  })
}

test("a missed move event falls back to inspecting the session, without leaving the queue stuck", async t => {
  const sent = { ...chat, directory: draftDirectory }
  const w = await windowWith(t, [sent], {})
  w.submit(sent)
  w.key()
  await settle()
  assert.equal(w.modal, null)
  w.locations.a = directory
  w.timeout()
  await settle()
  assert.ok(w.modal)
  await w.dismiss()
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), [])
})

test("a first send that still has no folder at timeout leaves the tab open until a new request", async t => {
  const sent = { ...chat, directory: draftDirectory }
  const w = await windowWith(t, [sent], {})
  w.submit(sent)
  w.key()
  await settle()
  w.timeout()
  await settle()
  assert.deepEqual(w.ids(), ["a"])
  assert.equal(w.events("info").length, 1)
  assert.deepEqual(w.events("close"), [])
  w.locations.a = directory
  w.moved("a", directory)
  await settle()
  assert.equal(w.modal, null)
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), [])
})

test("an ordinary project named Temporary-Chat uses the native shortcut", async t => {
  const regular = { ...chat, directory: "/work/Temporary-Chat" }
  const w = await windowWith(t, [regular], {})
  w.submit(regular)
  assert.equal(w.key(), false)
  w.remove("a")
  await settle()
  assert.deepEqual(w.log, [])
})

test("a failed preload can recover on native close, using the reopened tab's own id", async t => {
  const w = await windowWith(t, [ordinary, chat], { a: directory }, { offline: true })
  assert.equal(w.events("error").length, 0)
  assert.equal(w.events("inspect").length, 1)
  assert.equal(w.header.render({}, { sessionId: "a" }), null)
  w.offline = false
  w.replacementId = "restored"
  w.remove("a")
  await settle()
  assert.deepEqual(w.ids(), ["regular", "restored"])
  assert.equal(w.modal.data.title, "Alpha")
  await w.click("keep")
  assert.deepEqual(w.events("close"), [["close", "restored"]])
  assert.deepEqual(w.events("discard"), [])
})

test("late verification never takes focus back from a newly selected project", async t => {
  const w = await windowWith(t, [ordinary, chat], { a: directory }, { offline: true })
  w.offline = false
  const check = Promise.withResolvers()
  w.hold = check.promise
  w.remove("a")
  w.replace([{ ...ordinary, active: true }])
  check.resolve()
  await settle()
  assert.deepEqual(w.events("open"), [["open", "a", false]])
  assert.equal(w.modal.data.title, "Alpha")
  await w.dismiss()
  assert.deepEqual(w.events("focus"), [])
})

test("a shortcut close fails safely offline and late results cannot close a different tab", async t => {
  const w = await windowWith(t, [ordinary, chat], { a: directory }, { offline: true })
  w.key()
  await settle()
  assert.equal(w.events("inspect").length, 2)
  assert.equal(w.events("error").length, 1)
  assert.deepEqual(w.events("close"), [])
  const check = Promise.withResolvers()
  w.hold = check.promise
  w.offline = false
  w.key()
  await settle()
  w.replace([{ ...ordinary, active: true }, { ...chat, active: false }])
  check.resolve()
  await settle()
  assert.equal(w.modal, null)
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("discard"), [])
})

test("native restoration failure keeps the workspace and leaves the next request usable", async t => {
  const w = await windowWith(t)
  for (const failure of ["rejectOpen", "throwOpen"]) {
    w[failure] = true
    w.remove("a")
    await settle()
    assert.equal(w.modal, null)
    assert.deepEqual(w.events("discard"), [])
    w[failure] = false
    w.replace([ordinary, chat])
    await settle()
  }
  assert.equal(w.events("error").length, 2)
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), ["regular"])
})

test("a different workspace invalidates the outstanding choice and refreshes the next question", async t => {
  const w = await windowWith(t)
  w.key()
  await settle()
  const other = directory.replace("abcdef", "zzzzzz")
  w.locations.a = other
  w.replace([ordinary, { ...chat, directory: other }])
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("discard"), [])
  w.key()
  await settle()
  assert.equal(w.modal.data.folder, "20261230-170100-zzzzzz")
  await w.dismiss()
})

test("a tab briefly displaying its draft location during a reload still accepts the chosen answer", async t => {
  const w = await windowWith(t)
  const fallback = { ...chat, title: "Session", directory: draftDirectory }
  w.key()
  await settle()
  w.replace([ordinary, fallback])
  w.replace([ordinary, chat])
  w.replace([ordinary, fallback])
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular"])
  assert.deepEqual(w.events("discard"), [["discard", "a", directory]])
})

test("restoration can show the draft path before the server answers the native close check", async t => {
  const w = await windowWith(t)
  const check = Promise.withResolvers()
  w.hold = check.promise
  w.remove("a")
  await settle()
  w.replace([ordinary, { ...chat, directory: draftDirectory }])
  check.resolve()
  await settle()
  assert.equal(w.modal.data.folder, directory.split("/").at(-1))
  w.replace([ordinary, chat])
  await w.click("keep")
  assert.deepEqual(w.ids(), ["regular"])
  assert.deepEqual(w.events("discard"), [])
})

test("an actual server move back to the draft location cancels stale deletion", async t => {
  const w = await windowWith(t)
  w.key()
  await settle()
  w.locations.a = ""
  w.moved("a", draftDirectory)
  w.replace([ordinary, { ...chat, directory: draftDirectory }])
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("discard"), [])
  assert.equal(w.header.render({}, { sessionId: "a" }), null)
})

test("stale clicks, failed dialogs, and failed cleanup cannot dismiss a later question or retry deletion", async t => {
  const w = await windowWith(t)
  w.rejectDialog = true
  w.key()
  await settle()
  assert.equal(w.events("error").length, 1)
  assert.deepEqual(w.ids(), ["regular", "a"])
  w.rejectDialog = false
  w.key()
  await settle()
  const old = w.modal.buttons.find(b => b.key === "discard")
  await w.dismiss()
  w.key()
  await settle()
  old.onPress()
  await settle()
  assert.ok(w.modal)
  assert.deepEqual(w.events("discard"), [])
  w.discardFailed = true
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular"])
  assert.equal(w.events("discard").length, 1)
  assert.equal(w.events("error").length, 2)
})

test("an explicit choice is applied exactly once and only after successful dialog dismissal", async t => {
  const w = await windowWith(t)
  w.failDismiss = true
  w.key()
  await settle()
  await w.click("discard")
  assert.deepEqual(w.ids(), ["regular", "a"])
  assert.deepEqual(w.events("discard"), [])
  assert.equal(w.events("error").length, 1)
  await w.dismiss()
  w.failDismiss = false
  w.notifyOnClose = true
  w.key()
  await settle()
  await w.click("keep")
  assert.deepEqual(w.ids(), ["regular"])
  assert.deepEqual(w.events("close"), [["close", "a"]])
})
