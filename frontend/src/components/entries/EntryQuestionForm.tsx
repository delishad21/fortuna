"use client";

import { useState } from "react";
import { answerReviewQuestion } from "@/app/actions/review";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { formatOriginal, parseSgdAmount, questionEstimate } from "@/lib/foreignAmounts";
import type { EntryQuestion } from "@/lib/reviewTypes";

/**
 * An open question on an entry, in its Needs attention: the prompt, its
 * options as buttons, and a typed answer where one is allowed. An SGD amount
 * question is a field prefilled with Fortuna's estimate.
 */
export function EntryQuestionForm({
  transactionId,
  question,
  onAnswered,
  onError,
}: {
  transactionId: string;
  question: EntryQuestion;
  onAnswered: (message: string) => Promise<void> | void;
  onError: (err: unknown) => void;
}) {
  const sgd = question.field === "sgdAmount";
  const estimate = sgd ? questionEstimate(question) : null;
  const [other, setOther] = useState(estimate ? estimate.toFixed(2) : "");
  const [busy, setBusy] = useState<string | null>(null);

  const answer = async (key: string, body: { option?: string; value?: string; amountSource?: "user" }) => {
    setBusy(key);
    try {
      const result = await answerReviewQuestion({ transactionId, questionId: question.id, ...body });
      const also = result.alsoAnswered?.length ?? 0;
      await onAnswered(also ? `Answered, with ${also === 1 ? "1 other entry" : `${also} other entries`}.` : "Answered.");
      setOther("");
    } catch (err) {
      onError(err);
    } finally {
      setBusy(null);
    }
  };

  const context = question.context as { originalCurrency?: string; originalAmount?: number } | undefined;
  const prompt =
    sgd && context?.originalCurrency && context.originalAmount != null
      ? `${question.prompt} ${formatOriginal(context.originalCurrency, context.originalAmount)} charged`
      : question.prompt;
  const amount = sgd ? parseSgdAmount(other) : null;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-dark dark:text-white">{prompt}</p>
      {question.options.length ? (
        <div className="flex flex-wrap items-center gap-2">
          {question.options.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant="secondary"
              isLoading={busy === option.id}
              disabled={Boolean(busy)}
              onClick={() => void answer(option.id, { option: option.id })}
            >
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {sgd || question.allowOther ? (
        <form
          className="flex max-w-md items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (sgd && amount) void answer("other", { value: amount.toFixed(2), amountSource: "user" });
            else if (!sgd && other.trim()) void answer("other", { value: other.trim() });
          }}
        >
          <div className="min-w-0 flex-1">
            <TextInput
              value={other}
              inputMode={sgd ? "decimal" : undefined}
              placeholder={sgd ? "SGD amount" : "Something else"}
              aria-label={sgd ? "SGD amount" : "Your answer"}
              onChange={(event) => setOther(event.target.value)}
            />
          </div>
          <Button type="submit" size="sm" isLoading={busy === "other"} disabled={Boolean(busy) || (sgd ? !amount : !other.trim())}>
            {sgd ? "Save" : "Send"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
