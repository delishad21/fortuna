import { z } from "zod";
import { ChatError, ProviderChoice } from "../contracts";
/** The model and reasoning effort a connection runs with; effort is null where the provider has none. */
export type ModelChoice = { model: string; effort: string | null };
/** One model the connected account offers, with the reasoning efforts it supports. */
export type CatalogModel = {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
};
/** What a connection uses until the user picks something else. */
export const DEFAULT_MODELS: Record<ProviderChoice, ModelChoice> = {
  // GPT-6.2-Sol at low reasoning ("Sol Light"), the catalog's own default effort for it: fast, and reads images.
  codex: { model: "gpt-6.2-sol", effort: "low" },
  openrouter: { model: "openai/gpt-6-luna-pro", effort: null },
};
export const modelChoiceSchema = z
  .object({
    model: z.string().min(1).max(200),
    effort: z.string().min(1).max(40).nullable(),
  })
  .strict();
/** The connection's saved choice, or the provider's default when it has none. */
export function modelChoice(
  provider: ProviderChoice,
  connection?: { model?: string | null; effort?: string | null } | null,
): ModelChoice {
  return connection?.model
    ? { model: connection.model, effort: connection.effort ?? null }
    : DEFAULT_MODELS[provider];
}
const PLACE = "Choose another in Settings › Rules & AI.";
/**
 * Checks a choice against the account's live catalog. Never falls back: a model or effort
 * the account no longer offers is an error that says what to change.
 */
export function checkModelChoice(catalog: CatalogModel[], choice: ModelChoice) {
  const model = catalog.find((m) => m.id === choice.model);
  if (!model)
    throw new ChatError(
      409,
      `${choice.model} is unavailable for this account. ${PLACE}`,
    );
  if (choice.effort === null) {
    if (model.efforts.length)
      throw new ChatError(409, `Choose a reasoning effort for ${model.name}.`);
  } else if (!model.efforts.includes(choice.effort))
    throw new ChatError(
      409,
      `${model.name} ${choice.effort} reasoning is unavailable for this account. ${PLACE}`,
    );
  return choice;
}
