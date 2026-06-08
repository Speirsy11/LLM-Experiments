import { describe, expect, test } from "bun:test";
import { ClaudeCodeLLMProvider, CodexLLMProvider } from "../src/providers/cli.js";
import { HttpLLMProvider } from "../src/providers/http.js";
import { type ProcessRunRequest } from "../src/providers/process.js";

describe("CLI provider command construction", () => {
  test("Codex starts a new non-interactive session with codex exec", async () => {
    const calls: ProcessRunRequest[] = [];
    const provider = new CodexLLMProvider({
      runner: async (request) => {
        calls.push(request);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ result: "ok", session_id: "s1" }),
          stderr: "",
        };
      },
    });

    await provider.runTurn({ messages: [{ role: "user", content: "hello" }] });

    expect(calls[0]?.command).toBe("codex");
    expect(calls[0]?.args.slice(0, 3)).toEqual(["exec", "--json", "-"]);
  });

  test("Codex resumes using codex exec resume with the session id", async () => {
    const calls: ProcessRunRequest[] = [];
    const provider = new CodexLLMProvider({
      runner: async (request) => {
        calls.push(request);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ result: "ok", session_id: "s1" }),
          stderr: "",
        };
      },
    });

    await provider.runTurn({
      messages: [{ role: "user", content: "again" }],
      resume: true,
      sessionId: "s1",
    });

    expect(calls[0]?.args.slice(0, 5)).toEqual(["exec", "resume", "s1", "--json", "-"]);
  });

  test("Claude Code resumes with native session flags", async () => {
    const calls: ProcessRunRequest[] = [];
    const provider = new ClaudeCodeLLMProvider({
      runner: async (request) => {
        calls.push(request);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ result: "ok", session_id: "s1" }),
          stderr: "",
        };
      },
    });

    await provider.runTurn({
      messages: [{ role: "user", content: "again" }],
      resume: true,
      sessionId: "s1",
    });

    expect(calls[0]?.command).toBe("claude");
    expect(calls[0]?.args).toContain("--print");
    expect(calls[0]?.args).toContain("--output-format");
    expect(calls[0]?.args).toContain("--resume");
    expect(calls[0]?.args).toContain("s1");
  });
});

describe("HTTP provider", () => {
  test("OpenRouter uses chat completions with OpenRouter defaults", async () => {
    const previousKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const provider = new HttpLLMProvider({
      provider: "openrouter",
      fetcher: async (input, init) => {
        calls.push({ url: String(input), init: init ?? {} });
        return new Response(
          JSON.stringify({
            id: "cmpl_1",
            choices: [{ message: { role: "assistant", content: "ok" } }],
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
          }),
        );
      },
    });

    try {
      const result = await provider.runTurn({
        messages: [{ role: "user", content: "hello" }],
      });

      expect(result.ok).toBe(true);
      expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe(
        "Bearer sk-or-test",
      );

      const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
      expect(body.model).toBe("openrouter/auto");
      expect(body.messages).toEqual([{ role: "user", content: "hello" }]);
    } finally {
      if (previousKey === undefined) {
        delete process.env.OPENROUTER_API_KEY;
      } else {
        process.env.OPENROUTER_API_KEY = previousKey;
      }
    }
  });

  test("OpenRouter model and tool calls use chat completions format", async () => {
    let requestBody: Record<string, unknown> | undefined;
    const provider = new HttpLLMProvider({
      provider: "openrouter",
      apiKey: "sk-or-test",
      fetcher: async (_input, init) => {
        requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: "cmpl_2",
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: {
                        name: "lookup",
                        arguments: "{\"query\":\"docs\"}",
                      },
                    },
                  ],
                },
              },
            ],
          }),
        );
      },
    });

    const result = await provider.runTurn({
      messages: [{ role: "user", content: "find docs" }],
      model: "openai/gpt-5.2",
      tools: [
        {
          name: "lookup",
          description: "Look up a document.",
          parameters: {
            type: "object",
            properties: { query: { type: "string" } },
          },
        },
      ],
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(requestBody?.model).toBe("openai/gpt-5.2");
    expect(requestBody?.tools).toEqual([
      {
        type: "function",
        function: {
          name: "lookup",
          description: "Look up a document.",
          parameters: {
            type: "object",
            properties: { query: { type: "string" } },
          },
        },
      },
    ]);
    expect(result.value.toolCalls).toEqual([
      {
        id: "call_1",
        name: "lookup",
        arguments: { query: "docs" },
      },
    ]);
  });
});
