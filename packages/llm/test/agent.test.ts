import { describe, expect, test } from "bun:test";
import { runAgentTurn } from "../src/agent.js";
import { ok, type LLMResult } from "../src/result.js";
import {
  type LLMProvider,
  type LLMTurnRequest,
  type LLMTurnResponse,
} from "../src/types.js";

describe("runAgentTurn", () => {
  test("returns a final answer without tools", async () => {
    const provider = fakeProvider([
      ok({ text: "done", toolCalls: [], sessionId: "s1" }),
    ]);

    const result = await runAgentTurn({
      provider,
      messages: [{ role: "user", content: "hello" }],
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.text).toBe("done");
    expect(result.ok && result.value.sessionId).toBe("s1");
  });

  test("runs one tool call and resumes the same session", async () => {
    const provider = fakeProvider([
      ok({
        text: "",
        toolCalls: [{ id: "call_1", name: "lookup", arguments: { id: 1 } }],
        sessionId: "s1",
      }),
      ok({ text: "answer", toolCalls: [], sessionId: "s1" }),
    ]);

    const result = await runAgentTurn({
      provider,
      messages: [{ role: "user", content: "lookup" }],
      tools: [
        {
          definition: { name: "lookup" },
          execute: (args) => ({ args, value: 42 }),
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(provider.requests[1]?.resume).toBe(true);
    expect(provider.requests[1]?.sessionId).toBe("s1");
    expect(result.ok && result.value.text).toBe("answer");
  });

  test("runs multiple tool calls", async () => {
    const provider = fakeProvider([
      ok({
        text: "",
        toolCalls: [
          { id: "call_1", name: "one", arguments: {} },
          { id: "call_2", name: "two", arguments: {} },
        ],
        sessionId: "s1",
      }),
      ok({ text: "done", toolCalls: [], sessionId: "s1" }),
    ]);

    const result = await runAgentTurn({
      provider,
      messages: [{ role: "user", content: "go" }],
      tools: [
        { definition: { name: "one" }, execute: () => "1" },
        { definition: { name: "two" }, execute: () => "2" },
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.messages.some((message) => message.role === "tool")).toBe(
      true,
    );
  });

  test("fails when a requested tool is missing", async () => {
    const provider = fakeProvider([
      ok({
        text: "",
        toolCalls: [{ id: "call_1", name: "missing", arguments: {} }],
        sessionId: "s1",
      }),
    ]);

    const result = await runAgentTurn({
      provider,
      messages: [{ role: "user", content: "go" }],
      tools: [],
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("missing_tool");
  });

  test("fails when the tool loop reaches its iteration limit", async () => {
    const provider = fakeProvider([
      ok({
        text: "",
        toolCalls: [{ id: "call_1", name: "again", arguments: {} }],
        sessionId: "s1",
      }),
      ok({
        text: "",
        toolCalls: [{ id: "call_2", name: "again", arguments: {} }],
        sessionId: "s1",
      }),
    ]);

    const result = await runAgentTurn({
      provider,
      messages: [{ role: "user", content: "loop" }],
      tools: [{ definition: { name: "again" }, execute: () => "again" }],
      maxIterations: 2,
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("tool_loop_limit");
  });
});

function fakeProvider(responses: LLMResult<LLMTurnResponse>[]): LLMProvider & {
  requests: LLMTurnRequest[];
} {
  return {
    name: "codex",
    requests: [],
    async runTurn(request) {
      this.requests.push(request);
      return responses.shift() ?? ok({ text: "", toolCalls: [], sessionId: request.sessionId });
    },
  };
}
