import { Rpc } from "@opencode/plugin"

const location = {
  type: "object",
  properties: { directory: { type: "string" } },
  required: ["directory"],
  additionalProperties: false,
} as const

export const TemporaryChat = Rpc.define({
  id: "opencode-temporary-chat",
  events: {},
  methods: {
    draft: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: location,
    },
    inspect: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: location,
    },
    discard: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" }, expected: { type: "string" } },
        required: ["sessionID", "expected"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { status: { type: "string" } },
        required: ["status"],
        additionalProperties: false,
      },
    },
  },
})
