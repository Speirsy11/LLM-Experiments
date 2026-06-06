export type LLMResult<T> = LLMSuccess<T> | LLMFailure;

export interface LLMSuccess<T> {
  ok: true;
  value: T;
}

export interface LLMFailure {
  ok: false;
  error: LLMError;
}

export type LLMErrorCode =
  | "abort"
  | "http_error"
  | "invalid_request"
  | "missing_session"
  | "missing_tool"
  | "parse_error"
  | "provider_error"
  | "tool_error"
  | "tool_loop_limit";

export interface LLMError {
  code: LLMErrorCode;
  message: string;
  cause?: unknown;
  providerMetadata?: Record<string, unknown>;
}

export function ok<T>(value: T): LLMSuccess<T> {
  return { ok: true, value };
}

export function err(
  code: LLMErrorCode,
  message: string,
  options: {
    cause?: unknown;
    providerMetadata?: Record<string, unknown>;
  } = {},
): LLMFailure {
  return {
    ok: false,
    error: {
      code,
      message,
      cause: options.cause,
      providerMetadata: options.providerMetadata,
    },
  };
}
