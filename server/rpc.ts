import { Rpc } from "@opencode/plugin"

// Opening the composer needs only the existing draft location.
export const TemporaryChat = Rpc.define({
  id: "opencode-temporary-chat",
  events: {},
  methods: {
    draft: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: {
        type: "object",
        properties: { directory: { type: "string" } },
        required: ["directory"],
        additionalProperties: false,
      },
    },
  },
})
