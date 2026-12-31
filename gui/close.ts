import { lookupDirectory } from "./rpc.ts"

// A just-promoted tab may still display Temporary-Chat. This is only a hint:
// the server verifies the session and marker before showing a question.
const draft = /(?:^|[\\/])server[\\/]Temporary-Chat[\\/]?$/
const workspace = /(?:^|[\\/])\d{8}-\d{6}-[A-Za-z0-9]{6}[\\/]?$/
type ChatTab = TabInfo & { sessionId: string }
type Choice = "keep" | "discard" | "cancel"

function possibleChat(tab: TabInfo): tab is ChatTab {
  return tab.server === "local" && tab.kind === "session" && !!tab.sessionId &&
    (draft.test(tab.directory) || workspace.test(tab.directory))
}

// While reloading a session, Desktop can briefly fall back to the original
// tab's draft path. Only a server move or another real path invalidates it.
function matches(tab: ChatTab, directory: string) {
  return tab.directory === directory || draft.test(tab.directory)
}

export function watchChatClose(ctx: WindowContext, ui: UiLibrary) {
  const tabs = ctx.GetService("Tabs")
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const toast = ctx.GetService("Toast")
  const layout = ctx.GetService("Layout")
  const commands = ctx.GetService("Commands")
  const composer = ctx.GetService("Composer")
  const starting = new Map<string, { ready: Promise<void>; finish: () => void }>()

  let answer: ((choice: Choice) => void) | undefined
  let question = 0
  function choose(choice: Choice, token: number) {
    if (token !== question) return
    const resolve = answer
    if (!resolve) return
    answer = undefined
    try {
      if (choice !== "cancel") dialog.Close()
    } catch {
      resolve("cancel")
      toast.Error("无法关闭确认框", "临时聊天和文件夹已保留。")
      return
    }
    resolve(choice)
  }
  ctx.AddDialog<{ title: string; folder: string; token: number }>({
    id: "save-folder", title: "是否保存临时聊天文件夹？",
    onDismiss: () => choose("cancel", question),
    render: (_, { data }) => ui.col({ w: "full", pad: 16, gap: 6 }, [
      ui.text("是否保存临时聊天文件夹？", { size: 15, weight: "semibold", color: "text-strong" }),
      ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.text(data?.title || "临时聊天", { truncate: true, shrink: true }),
        ui.text(data?.folder ?? "", { color: "text-muted", size: 12, mono: true }),
      ]),
      ui.text("关闭标签后，聊天记录仍会保留。", { color: "text-muted" }),
      ui.row({ w: "full", gap: 8, mt: 16, align: "center" }, [
        ui.text("按 Esc 取消关闭", { color: "text-muted", size: 12, grow: 1 }),
        ui.button({ key: "discard", text: "否，删除", variant: "danger", onPress: () => choose("discard", data?.token ?? 0) }),
        ui.button({ key: "keep", text: "是，保留", variant: "contrast", autofocus: true, onPress: () => choose("keep", data?.token ?? 0) }),
      ]),
    ]),
  })

  function find(sessionID: string) {
    return tabs.List().find(tab => tab.server === "local" && tab.sessionId === sessionID)
  }

  async function inspect(sessionID: string) {
    const start = starting.get(sessionID)
    if (start) await start.ready
    const result = await lookupDirectory(server, "inspect", { sessionID })
    const directory = result.json?.output?.directory
    if (!result.ok || typeof directory !== "string") throw new Error("inspect")
    return directory
  }

  async function discard(sessionID: string, directory: string) {
    if (find(sessionID) || tabs.List().some(tab => tab.server === "local" && tab.directory === directory)) {
      toast.Info("已保留临时文件夹", "另一个标签仍在使用这个文件夹。")
      return
    }
    const response = await server.RpcAsync<{ output?: { status: string } }>(
      "opencode-temporary-chat", "discard", { sessionID, expected: directory }, { server: "local", timeout: 120 },
    )
    const status = response.json?.output?.status
    if (!response.ok || !status) throw new Error("discard")
    if (status === "deleted") toast.Success("已删除临时文件夹", "聊天记录仍可从「搜索会话」找回。")
    else toast.Info("已保留临时文件夹", status === "shared" ? "其他会话还在使用这个文件夹。"
      : status === "modified" ? "文件夹中有其他文件或配置已更改。" : "会话位置或文件夹已变更。")
  }

  // Cache only an open chat's confirmed location. Discard always revalidates
  // ownership and the expected directory on the server.
  const verified = new Map<string, string>()
  const pending = new Map<string, "asking" | "closing">()
  let previous = tabs.List()
  let queue = Promise.resolve()
  const header = ctx.AddSlot({
    id: "close-chat", at: "session.header", order: 5,
    render(_, { sessionId, compact, server }) {
      if ((server && server !== "local") || !sessionId || !verified.has(sessionId) || !find(sessionId)?.active) return null
      const props = {
        key: "close-chat", icon: "xmark-small", label: "关闭临时聊天",
        variant: "ghost-muted", size: "small",
        onPress() {
          const tab = find(sessionId)
          if (verified.has(sessionId) && tab?.active && possibleChat(tab) && !dialog.AnyOpen()) request(tab)
        },
      } as const
      return compact ? ui.iconButton({ ...props, help: props.label }) : ui.button({ ...props, text: props.label })
    },
  })

  function setVerified(id: string, directory?: string) {
    if (verified.get(id) === directory) return
    if (directory) verified.set(id, directory)
    else verified.delete(id)
    header.Refresh()
  }

  function remember(tab: ChatTab, moved = false) {
    const id = tab.sessionId
    task.spawn(async () => {
      try {
        // Desktop publishes a draft's new session ID before the service has
        // persisted it. Let the first prompt finish promoting the session.
        if (!moved && draft.test(tab.directory)) await task.wait(0.35)
        if (pending.has(id) || verified.has(id) || find(id)?.directory !== tab.directory) return
        const directory = await inspect(id)
        if (directory && !pending.has(id) && !verified.has(id) && find(id)?.directory === tab.directory) {
          setVerified(id, directory)
        }
      } catch {
        // A failed preload is retried on close.
      }
    })
  }

  // Contract 1.22 only reports a native tab-strip × after removal. Put a
  // verified session back immediately, without taking focus from another tab.
  function restore(tab: ChatTab, index: number, focus = tab.active) {
    try {
      const id = tabs.Open({ server: "local", sessionId: tab.sessionId, focus })
      if (!id) throw new Error("open")
      tabs.Move(id, index + 1)
      request({ ...tab, id }, true)
    } catch {
      setVerified(tab.sessionId)
      toast.Error("无法恢复临时聊天标签", "文件夹和聊天记录已保留，可从「搜索会话」重新打开。")
    }
  }

  async function confirm(tab: ChatTab, native: boolean) {
    const id = tab.sessionId
    const firstSend = starting.has(id)
    const directory = native ? await inspect(id) : verified.get(id) ?? await inspect(id)
    const current = find(id)
    if (!current || current.id !== tab.id || !possibleChat(current) || (!native && !current.active)) return
    if (directory ? !matches(current, directory) : current.directory !== tab.directory) return
    if (firstSend && !directory) {
      toast.Info("临时聊天文件夹尚未就绪", "标签已保留，请稍后再关闭。")
      return
    }
    let choice: Choice = "keep"
    if (directory) {
      setVerified(id, directory)
      if (dialog.AnyOpen()) return
      try {
        choice = await new Promise<Choice>(resolve => {
          answer = resolve
          dialog.Open("save-folder", { title: tab.title, folder: directory.split(/[\\/]/).pop(), token: ++question })
        })
      } finally {
        answer = undefined
      }
      if (choice === "cancel") {
        if (find(id)?.active) composer.Focus()
        return
      }
    }

    // The host applies Tabs.Close after the callback. Absorb that notification
    // and check that the tab actually left before allowing a destructive RPC.
    const target = find(id)
    if (!target || target.id !== current.id || !possibleChat(target)) return
    if (directory && (verified.get(id) !== directory || !matches(target, directory))) return
    pending.set(id, "closing")
    tabs.Close(current.id)
    await task.wait()
    if (find(id)) throw new Error("close")
    previous = previous.filter(t => t.id !== current.id)
    setVerified(id)
    if (choice === "discard") {
      task.spawn(() => discard(id, directory).catch(() => {
        toast.Error("无法删除临时文件夹", "请检查本机服务和文件夹权限。聊天记录仍会保留。")
      }))
    }
  }

  function request(tab: ChatTab, native = false) {
    const id = tab.sessionId
    if (pending.has(id)) return
    pending.set(id, "asking")
    queue = queue.then(() => confirm(tab, native)).catch(() => {
      toast.Error("无法确认关闭临时聊天", "请检查本机服务和插件权限。聊天记录仍会保留。")
    }).finally(() => {
      pending.delete(id)
      const current = find(id)
      if (!current || !possibleChat(current)) setVerified(id)
      else if (!verified.has(id) && current.directory !== tab.directory) remember(current)
    })
  }

  function onRemoval(tab: ChatTab, index: number) {
    const id = tab.sessionId
    if (pending.get(id) === "closing") return
    if (verified.has(id)) {
      restore(tab, index)
      return
    }
    // First send and history restoration can race the preload. Restore a
    // just-submitted draft only if it belongs to this installation.
    const active = tabs.List().find(t => t.active)?.id
    task.spawn(async () => {
      try {
        const result = starting.has(id) ? await lookupDirectory(server, "draft", {}) : undefined
        const submitted = result?.ok && result.json?.output?.directory === tab.directory
        const folder = submitted ? undefined : await inspect(id)
        if ((!submitted && !folder) || find(id) || pending.get(id) === "closing") return
        if (folder) setVerified(id, folder)
        restore(tab, index, tab.active && tabs.List().find(t => t.active)?.id === active)
      } catch {
        toast.Error("无法检查临时聊天文件夹", "未删除文件夹，聊天记录仍会保留。")
      }
    })
  }

  // Keyboard commands run before Desktop closes the tab. Decline the key
  // synchronously for drafts, ordinary sessions and focused side panels.
  ctx.AddCommand({
    id: "close", title: "关闭临时聊天", hidden: true, editable: true, requiresSession: true,
    bind: "mod+w", follows: "tab.close",
    run() {
      const tab = tabs.List().find(t => t.active)
      if (!tab || !possibleChat(tab) || layout.RegionFocused() ||
          commands.Keybind("tab.close") !== commands.Keybind("opencode-temporary-chat.close")) return false
      if (!dialog.AnyOpen()) request(tab)
    },
  })

  // Desktop assigns the session ID before the server runs the first prompt
  // hook. Wait for that move, even if the user closes immediately after Send.
  composer.Submitted.Connect(({ sessionId, directory }) => {
    if (!sessionId || !directory || !draft.test(directory) || verified.has(sessionId) || starting.has(sessionId)) return
    let finish!: () => void
    const ready = new Promise<void>(resolve => { finish = resolve })
    starting.set(sessionId, { ready, finish })
    // A failed send or a lost event must not block future close requests.
    const timeout = task.delay(5, finish)
    void ready.then(() => {
      starting.delete(sessionId)
      task.cancel(timeout)
    })
  })
  server.OnEvent<{ sessionID: string; location: { directory: string } }>("session.moved", { server: "local" }).Connect(({ data }) => {
    const id = data.sessionID
    starting.get(id)?.finish()
    const tab = find(id)
    if (!tab || !possibleChat(tab) || verified.get(id) === data.location.directory) return
    setVerified(id)
    if (!pending.has(id) && workspace.test(data.location.directory)) remember(tab, true)
  })
  for (const tab of previous) if (possibleChat(tab)) remember(tab)
  tabs.Changed.Connect(() => {
    const current = tabs.List()
    const prior = previous
    previous = current
    const remaining = new Set(current.filter(t => t.server === "local").map(t => t.sessionId))
    const before = new Map(prior.filter(t => t.server === "local").map(t => [t.sessionId, t]))
    for (const [index, tab] of prior.entries()) {
      if (possibleChat(tab) && !remaining.has(tab.sessionId)) onRemoval(tab, index)
    }
    for (const tab of current) {
      if (tab.server !== "local" || !tab.sessionId) continue
      const old = before.get(tab.sessionId)
      if (pending.has(tab.sessionId) && !old) continue
      if (!possibleChat(tab)) {
        setVerified(tab.sessionId)
        continue
      }
      const folder = verified.get(tab.sessionId)
      if (folder && !matches(tab, folder)) {
        setVerified(tab.sessionId)
      }
      if (!pending.has(tab.sessionId) && !verified.has(tab.sessionId) && (old?.directory !== tab.directory || old.title !== tab.title)) {
        remember(tab)
      }
    }
  })
}
