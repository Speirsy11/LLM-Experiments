import { type LLMMessage, type LLMToolCall } from "./types.js";

export function getMessageText(message: LLMMessage): string {
  if (typeof message.content === "string") {
    return message.content;
  }

  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function createAssistantToolCallMessage(toolCalls: LLMToolCall[]): LLMMessage {
  return {
    role: "assistant",
    content: toolCalls.map((toolCall) => ({
      type: "tool_call",
      toolCall,
    })),
  };
}

export function createToolResultMessage(
  toolCall: LLMToolCall,
  result: unknown,
): LLMMessage {
  return {
    role: "tool",
    toolCallId: toolCall.id,
    name: toolCall.name,
    content: [
      {
        type: "tool_result",
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        result,
      },
    ],
  };
}

export function serializeMessagesForPrompt(messages: LLMMessage[]): string {
  return JSON.stringify({ messages }, null, 2);
}
