import { describe, expect, test } from "bun:test";
import { ClaudeCodeLLMProvider, CodexLLMProvider } from "../src/providers/cli.js";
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
