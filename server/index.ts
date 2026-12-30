import { Plugin } from "@opencode/plugin"
import { TemporaryChat } from "./rpc.ts"
import { draftDirectory, draftLocation, firstPrompt, isChatWorkspace } from "./workspace.ts"

// Desktop also contributes client tools that are not filtered by the
// workspace's permission rules. Keep them out of chat requests as well.
function chatOnly(request: { tools: Record<string, unknown> }) {
  for (const name of Object.keys(request.tools)) delete request.tools[name]
}

export default Plugin.define({
  id: "opencode-temporary-chat",
  async setup(ctx) {
    const rpc = await ctx.rpc.register(TemporaryChat, {
      draft: async () => draftLocation(ctx.options.directory),
    })
    const registrations: { dispose(): Promise<void> }[] = [rpc]
    const draft = ctx.location.directory === draftDirectory
    if (draft) {
      registrations.push(await ctx.session.hook("prompt", firstPrompt(ctx.session, ctx.options.directory)))
    }
    if (draft || await isChatWorkspace(ctx.location.directory)) {
      registrations.push(
        await ctx.session.hook("context", chatOnly),
        await ctx.session.hook("generate", chatOnly),
        await ctx.session.hook("compaction", chatOnly),
      )
    }
    return async () => {
      for (const registration of registrations) await registration.dispose()
    }
  },
})
