// The local service registers RPCs asynchronously during startup. Retry
// read-only lookups only for a missing registration, never on a timeout.
export async function lookupDirectory(server: ServerService, method: "draft" | "inspect", input: { sessionID?: string }) {
  const call = () => server.RpcAsync<{ output?: { directory: string }; type?: string }>(
    "opencode-temporary-chat", method, input, { server: "local", timeout: 15 },
  )
  let result = await call()
  for (const delay of [0.25, 0.75, 1.5]) {
    if (result.json?.type !== "rpc.unavailable") break
    await task.wait(delay)
    result = await call()
  }
  return result
}
