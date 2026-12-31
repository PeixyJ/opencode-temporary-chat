import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { watchChatClose } from "./close.ts"
import { lookupDirectory } from "./rpc.ts"

export default plugin.defineWindow(ctx => {
  const server = ctx.GetService("Server")
  const tabs = ctx.GetService("Tabs")
  const toast = ctx.GetService("Toast")
  const title = "新建临时聊天"
  let busy = false

  watchChatClose(ctx, ui)

  function open() {
    if (busy) return
    busy = true
    button.Refresh()
    task.spawn(async () => {
      try {
        const result = await lookupDirectory(server, "draft", {})
        const directory = result.json?.output?.directory
        if (!result.ok || !directory) {
          toast.Error("无法新建临时聊天", result.status === 0 || result.status === 404 || result.json?.type === "rpc.unavailable"
            ? "请确认本机 OpenCode 服务和临时聊天插件已启用。"
            : "请检查临时聊天的保存位置和文件夹写入权限。")
          return
        }
        // Opening in the background first keeps Desktop's default folder for
        // ordinary drafts. The host owns the entire composer and transcript.
        const id = tabs.Open({ server: "local", directory, focus: false })
        if (id) tabs.Focus(id)
        else toast.Error("无法打开临时聊天", "请检查本机 OpenCode 服务的连接。")
      } catch {
        toast.Error("无法新建临时聊天", "请检查本机服务和插件权限。")
      } finally {
        busy = false
        button.Refresh()
      }
    })
  }

  // The stock plugin pill always uses the accent color. Use the same muted
  // icon button, size and theme states as the native Automations control.
  const button = ctx.AddSlot({
    id: "open", at: "titlebar.end",
    render: () => ui.iconButton({
      key: "temporary-chat-open", icon: "temporary", label: title,
      help: busy ? "正在打开临时聊天…" : title,
      variant: "ghost-muted", size: "large", w: 36, h: 28,
      disabled: busy, onPress: open,
    }),
  })
  ctx.AddCommand({
    id: "open", title, description: "首次发送时创建独立工作目录，聊天记录保留在会话历史中",
    keywords: "temporary chat linshi 临时对话", bind: "mod+shift+j", editable: true,
    requiresSession: false, run: open,
  })
})
