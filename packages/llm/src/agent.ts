import { err, ok, type LLMResult } from "./result.js";
import {
  type LLMMessage,
  type LLMToolDefinition,
  type RunAgentOptions,
  type RunAgentResponse,
} from "./types.js";
import {
  createAssistantToolCallMessage,
  createToolResultMessage,
} from "./messages.js";

const DEFAULT_MAX_ITERATIONS = 8;

export async function runAgentTurn(
  options: RunAgentOptions,
): Promise<LLMResult<RunAgentResponse>> {
  const messages: LLMMessage[] = [...options.messages];
  const tools = options.tools ?? [];
  const toolDefinitions: LLMToolDefinition[] = tools.map((tool) => tool.definition);
  const toolHandlers = new Map(tools.map((tool) => [tool.definition.name, tool.execute]));
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  let sessionId = options.sessionId;
  let lastUsage: RunAgentResponse["usage"];
  let lastProviderMetadata: RunAgentResponse["providerMetadata"];
  let lastProviderSession: RunAgentResponse["providerSession"];

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const response = await options.provider.runTurn({
      messages,
      tools: toolDefinitions,
      sessionId,
      resume: Boolean(sessionId),
      model: options.model,
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
      signal: options.signal,
      providerOptions: options.providerOptions,
    });

    if (!response.ok) {
      return err(response.error.code, response.error.message, {
        cause: response.error.cause,
        providerMetadata: response.error.providerMetadata,
      });
    }

    const value = response.value;
    sessionId = value.sessionId ?? sessionId;
    lastUsage = value.usage;
    lastProviderMetadata = value.providerMetadata;
    lastProviderSession = value.providerSession;

    if (value.messages) {
      messages.push(...value.messages);
    } else if (value.text.length > 0) {
      messages.push({ role: "assistant", content: value.text });
    }

    if (value.toolCalls.length === 0) {
      return ok({
        text: value.text,
        messages,
        sessionId,
        usage: lastUsage,
        providerMetadata: lastProviderMetadata,
        providerSession: lastProviderSession,
      });
    }

    if (!sessionId && options.provider.name !== "http") {
      return err(
        "missing_session",
        `${options.provider.name} returned tool calls without a session id to resume.`,
      );
    }

    messages.push(createAssistantToolCallMessage(value.toolCalls));

    for (const toolCall of value.toolCalls) {
      const handler = toolHandlers.get(toolCall.name);

      if (!handler) {
        return err("missing_tool", `No tool handler registered for '${toolCall.name}'.`, {
          providerMetadata: { toolCall },
        });
      }

      try {
        const result = await handler(toolCall.arguments, {
          sessionId,
          providerName: options.provider.name,
          messages,
          signal: options.signal,
        });
        messages.push(createToolResultMessage(toolCall, result));
      } catch (cause) {
        return err("tool_error", `Tool '${toolCall.name}' failed.`, { cause });
      }
    }
  }

  return err(
    "tool_loop_limit",
    `Tool loop reached the maximum of ${maxIterations} iterations.`,
  );
}
