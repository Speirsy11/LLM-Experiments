"use client";

import { FormEvent, useState } from "react";
import styles from "./page.module.css";

type ProviderName = "http" | "codex" | "claude-code";

const providers: { label: string; value: ProviderName }[] = [
  { label: "HTTP", value: "http" },
  { label: "Codex", value: "codex" },
  { label: "Claude Code", value: "claude-code" },
];

interface AskResponse {
  answer?: string;
  error?: string;
  provider?: ProviderName;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export default function Home() {
  const [question, setQuestion] = useState("");
  const [provider, setProvider] = useState<ProviderName>("http");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<AskResponse["usage"]>();
  const [isLoading, setIsLoading] = useState(false);

  async function askQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || isLoading) {
      return;
    }

    setIsLoading(true);
    setAnswer("");
    setError("");
    setUsage(undefined);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: trimmedQuestion, provider }),
      });
      const data = (await response.json()) as AskResponse;

      if (!response.ok) {
        setError(data.error ?? "The provider returned an error.");
        return;
      }

      setAnswer(data.answer ?? "");
      setUsage(data.usage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reach the app server.");
    } finally {
      setIsLoading(false);
    }
  }

  const canSend = question.trim().length > 0 && !isLoading;

  return (
    <main className={styles.page}>
      <section className={styles.shell}>
        <div className={styles.header}>
          <p className={styles.kicker}>LLM Experiments</p>
          <h1>Ask a question</h1>
        </div>

        <form className={styles.form} onSubmit={askQuestion}>
          <div className={styles.providerGroup} role="radiogroup" aria-label="LLM provider">
            {providers.map((option) => (
              <label
                className={
                  option.value === provider
                    ? `${styles.providerOption} ${styles.providerOptionActive}`
                    : styles.providerOption
                }
                key={option.value}
              >
                <input
                  checked={option.value === provider}
                  name="provider"
                  onChange={() => setProvider(option.value)}
                  type="radio"
                  value={option.value}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>

          <label className={styles.questionLabel} htmlFor="question">
            Question
          </label>
          <textarea
            className={styles.questionInput}
            id="question"
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What would you like to ask?"
            rows={7}
            value={question}
          />

          <button className={styles.submitButton} disabled={!canSend} type="submit">
            {isLoading ? "Waiting for response..." : "Send question"}
          </button>
        </form>

        <section className={styles.responsePanel} aria-live="polite">
          <div className={styles.responseHeader}>
            <h2>Response</h2>
            {usage?.totalTokens ? <span>{usage.totalTokens} tokens</span> : null}
          </div>
          {error ? <p className={styles.error}>{error}</p> : null}
          {answer ? <p className={styles.answer}>{answer}</p> : null}
          {!answer && !error ? (
            <p className={styles.empty}>The selected provider will answer here.</p>
          ) : null}
        </section>
      </section>
    </main>
  );
};
