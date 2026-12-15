"use client";
import { RULES } from "@/lib/glossary";

import { useState } from "react";
import { GripVertical, Plus, WandSparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Checkbox } from "@/components/ui/Checkbox";
import {
  createImportRule,
  deleteImportRule,
  getImportRules,
  updateImportRule,
  type ImportRule,
  type ImportRulePayload,
} from "@/app/actions/importRules";
import { undoReviewRule } from "@/app/actions/review";
import type { Category } from "@/app/actions/categories";
import { cardDisplay, type Account } from "@/lib/accountTypes";
import type { ParserOption } from "@/lib/parsers";
import {
  anyRulesCompete,
  moveItem,
  reorderedSortOrders,
  ruleDefaultName,
  ruleIsSuggestion,
  ruleParts,
  ruleUsedText,
} from "@/lib/ruleText";
import { cn } from "@/lib/utils";
import { useNoticeModal } from "@/components/settings/useNoticeModal";

const field =
  "w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm text-dark outline-none focus:border-primary dark:border-dark-3 dark:text-white";
const label = "flex flex-col gap-1 text-sm font-medium text-dark dark:text-white";

/** Empty clears an amount bound; anything else must be a non-negative number. */
const amountOf = (text: string) => {
  if (!text.trim()) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) throw new Error("Amounts must be zero or more");
  return value;
};

/** One rule in a small form: what it matches, where, and what it sets. Rarer options sit under More options. */
function RuleForm({
  rule,
  accounts,
  categories,
  parserOptions,
  nextSortOrder,
  onSaved,
  onCancel,
  onDelete,
}: {
  rule: ImportRule | null;
  accounts: Account[];
  categories: Category[];
  parserOptions: ParserOption[];
  nextSortOrder: number;
  onSaved: () => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [everything, setEverything] = useState(rule?.matchType === "always");
  const [matchValue, setMatchValue] = useState(rule?.matchValue ?? "");
  const [accountId, setAccountId] = useState(rule?.accountId ?? "");
  const [cardId, setCardId] = useState(rule?.cardId ?? "");
  const [category, setCategory] = useState(rule?.setCategoryName ?? "");
  const [ruleLabel, setRuleLabel] = useState(rule?.setLabel ?? "");
  const [internal, setInternal] = useState(rule?.markInternal ?? false);
  const [amountMin, setAmountMin] = useState(rule?.amountMin == null ? "" : String(rule.amountMin));
  const [amountMax, setAmountMax] = useState(rule?.amountMax == null ? "" : String(rule.amountMax));
  const [caseSensitive, setCaseSensitive] = useState(rule?.caseSensitive ?? false);
  const [parserId, setParserId] = useState(rule?.parserId ?? "");
  const [name, setName] = useState(rule?.name ?? "");
  const [more, setMore] = useState(
    Boolean(rule && (rule.amountMin != null || rule.amountMax != null || rule.caseSensitive || rule.parserId)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = accounts.filter((account) => !account.archived || account.id === rule?.accountId);
  const account = open.find((item) => item.id === accountId);
  const scopeChanged = (rule?.accountId ?? "") !== accountId || (rule?.cardId ?? "") !== cardId;
  // A rule from before accounts, scoped only by a statement identifier, keeps it until the account is changed.
  const legacyIdentifier = !rule?.accountId && !scopeChanged ? rule?.accountIdentifier : null;

  async function save() {
    setBusy(true);
    setError("");
    try {
      if (!everything && !matchValue.trim()) throw new Error("Type the text the description has");
      const min = amountOf(amountMin);
      const max = amountOf(amountMax);
      if (min != null && max != null && min > max) throw new Error("The lowest amount is above the highest");
      const draft = {
        matchType: everything ? ("always" as const) : ("description_contains" as const),
        matchValue: everything ? null : matchValue.trim(),
        setCategoryName: internal ? null : category || null,
        setLabel: ruleLabel.trim() || null,
        markInternal: internal,
        amountMin: min,
        amountMax: max,
      };
      const payload: ImportRulePayload = {
        ...draft,
        name: name.trim() || ruleDefaultName(draft),
        caseSensitive,
        parserId: parserId || null,
        ...(rule && !scopeChanged
          ? {}
          : { accountId: accountId || null, cardId: cardId || null, accountIdentifier: null }),
        ...(rule ? {} : { sortOrder: nextSortOrder, enabled: true }),
      };
      if (rule) await updateImportRule(rule.id, payload);
      else await createImportRule(payload);
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-stroke p-4 dark:border-dark-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          When the description has
          <input
            value={everything ? "" : matchValue}
            disabled={everything}
            maxLength={200}
            onChange={(e) => setMatchValue(e.target.value)}
            placeholder={everything ? "Every entry" : "e.g. GRAB"}
            className={`${field} font-normal disabled:opacity-60`}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-dark dark:text-white">On</span>
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={accountId}
              placeholder="Any account"
              options={[
                { value: "", label: "Any account" },
                ...open.map((item) => ({ value: item.id, label: item.name, color: item.color })),
              ]}
              onChange={(value) => {
                setAccountId(value);
                setCardId("");
              }}
            />
            <Select
              value={cardId}
              disabled={!account || account.cards.length === 0}
              placeholder="Any card"
              options={[
                { value: "", label: "Any card" },
                ...(account?.cards ?? []).map((card) => ({ value: card.id, label: cardDisplay(card) })),
              ]}
              onChange={setCardId}
            />
          </div>
          {legacyIdentifier ? (
            <span className="text-xs text-dark-5 dark:text-dark-6">Statement {legacyIdentifier}</span>
          ) : null}
        </div>
      </div>
      <label className="inline-flex w-fit items-center gap-2 text-sm text-dark dark:text-white">
        <Checkbox checked={everything} onChange={setEverything} aria-label="Every entry, whatever its description" />
        Every entry, whatever its description
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Category"
          value={internal ? "" : category}
          disabled={internal}
          placeholder="Leave as it is"
          options={[
            { value: "", label: "Leave as it is" },
            ...categories.map((item) => ({ value: item.name, label: item.name, color: item.color })),
          ]}
          onChange={setCategory}
        />
        <label className={label}>
          Label
          <input
            value={ruleLabel}
            maxLength={120}
            onChange={(e) => setRuleLabel(e.target.value)}
            placeholder="Leave as it is"
            className={`${field} font-normal`}
          />
        </label>
      </div>
      <label className="inline-flex w-fit items-center gap-2 text-sm text-dark dark:text-white">
        <Checkbox checked={internal} onChange={setInternal} aria-label="Internal transfer, not spending" />
        Internal transfer, not spending
      </label>

      <button
        type="button"
        onClick={() => setMore((value) => !value)}
        aria-expanded={more}
        className="w-fit text-xs font-medium text-primary"
      >
        {more ? "Fewer options" : "More options"}
      </button>
      {more ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium text-dark dark:text-white">Only for amounts</span>
            <div className="flex items-center gap-2">
              <input
                value={amountMin}
                inputMode="decimal"
                placeholder="From"
                aria-label="Lowest amount"
                onChange={(e) => setAmountMin(e.target.value)}
                className={`${field} font-normal`}
              />
              <span className="text-sm text-dark-5 dark:text-dark-6">to</span>
              <input
                value={amountMax}
                inputMode="decimal"
                placeholder="To"
                aria-label="Highest amount"
                onChange={(e) => setAmountMax(e.target.value)}
                className={`${field} font-normal`}
              />
            </div>
          </div>
          <Select
            label="Only for statements from"
            value={parserId}
            placeholder="Any statement, email or entry"
            options={[
              { value: "", label: "Any statement, email or entry" },
              ...parserOptions.map((parser) => ({ value: parser.id, label: parser.name })),
            ]}
            onChange={setParserId}
          />
          <label className={label}>
            Name
            <input
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              placeholder="Named after what it matches"
              className={`${field} font-normal`}
            />
          </label>
          <label className="inline-flex items-center gap-2 self-end pb-2 text-sm text-dark dark:text-white">
            <Checkbox checked={caseSensitive} onChange={setCaseSensitive} aria-label="Match upper and lower case exactly" />
            Match upper and lower case exactly
          </label>
        </div>
      ) : null}

      {error && (
        <p role="alert" className="text-sm text-red">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" isLoading={busy} disabled={busy}>
          {rule ? "Save changes" : "Add rule"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {onDelete ? (
          <Button type="button" size="sm" variant="ghost" className="ml-auto text-red" onClick={onDelete}>
            Delete rule
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** A rule as one sentence, with what it has done and its on/off switch. */
function RuleSentence({ rule }: { rule: ImportRule }) {
  const { where, match, amount, outcome } = ruleParts(rule);
  return (
    <p className="break-words text-sm text-dark dark:text-white">
      {where ? <span>{where}: </span> : null}
      <span className="font-semibold">{match}</span>
      {amount ? <span>, {amount}</span> : null}
      <span> → {outcome}</span>
    </p>
  );
}

/**
 * Rules: lasting facts as plain sentences ("UOB One Card ••4591: GRAB → Transport").
 * Each opens its own small editor. Rules apply top to bottom and the first to set
 * a value keeps it, so the list can be dragged; the order is only pointed out when
 * two rules can match the same entry.
 */
export function RulesPanel({
  initialRules,
  accounts,
  categories,
  parserOptions,
}: {
  initialRules: ImportRule[];
  accounts: Account[];
  categories: Category[];
  parserOptions: ParserOption[];
}) {
  const [rules, setRules] = useState<ImportRule[]>(initialRules);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [error, setError] = useState("");
  const { showModal, modal } = useNoticeModal();
  const ruleCategories = categories.filter((category) => !category.tripOnly);
  const nextSortOrder = (rules.reduce((max, rule) => Math.max(max, rule.sortOrder), 0) || 0) + 10;
  const orderMatters = anyRulesCompete(rules);

  const load = async () => setRules((await getImportRules()));

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      await load().catch(() => {});
    }
  }

  const toggle = (rule: ImportRule) =>
    run(async () => {
      setRules((prev) => prev.map((item) => (item.id === rule.id ? { ...item, enabled: !rule.enabled } : item)));
      await updateImportRule(rule.id, { enabled: !rule.enabled });
    });

  const reorder = (from: number, to: number) =>
    run(async () => {
      const next = moveItem(rules, from, to);
      if (next === rules) return;
      const changes = reorderedSortOrders(next);
      const sortOrders = new Map(changes.map((change) => [change.id, change.sortOrder]));
      setRules(next.map((rule) => ({ ...rule, sortOrder: sortOrders.get(rule.id) ?? rule.sortOrder })));
      for (const change of changes) await updateImportRule(change.id, { sortOrder: change.sortOrder });
    });

  const remove = (rule: ImportRule) =>
    showModal("warning", "Delete this rule?", "Entries it already classified keep their category.", () =>
      void run(async () => {
        await deleteImportRule(rule.id);
        setEditing(null);
        await load();
      }),
    );

  const undo = (rule: ImportRule) =>
    run(async () => {
      await undoReviewRule(rule.id);
      await load();
    });

  const saved = async () => {
    setEditing(null);
    await load();
  };

  return (
    <section id="rules" aria-label={RULES.rules}>
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <WandSparkles className="h-6 w-6 shrink-0 text-primary" />
              <div className="min-w-0">
                <CardTitle>{RULES.rules}</CardTitle>
                <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
                  Facts that always hold. They apply to statements, emails and assistant entries alike, before the AI
                  decides.
                </p>
              </div>
            </div>
            {editing === null && (
              <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={() => setEditing("new")}>
                Add
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {editing === "new" && (
            <RuleForm
              rule={null}
              accounts={accounts}
              categories={ruleCategories}
              parserOptions={parserOptions}
              nextSortOrder={nextSortOrder}
              onCancel={() => setEditing(null)}
              onSaved={saved}
            />
          )}
          {rules.length === 0 && editing !== "new" && (
            <p className="text-sm text-dark-5 dark:text-dark-6">No rules yet.</p>
          )}
          {orderMatters && editing === null ? (
            <p className="text-xs text-dark-5 dark:text-dark-6">
              Some rules can match the same entries; the one higher in the list wins. Drag a rule by its handle to
              change the order.
            </p>
          ) : null}
          <ul className="divide-y divide-stroke dark:divide-dark-3">
            {rules.map((rule, index) =>
              editing === rule.id ? (
                <li key={rule.id} className="py-3">
                  <RuleForm
                    rule={rule}
                    accounts={accounts}
                    categories={ruleCategories}
                    parserOptions={parserOptions}
                    nextSortOrder={nextSortOrder}
                    onCancel={() => setEditing(null)}
                    onSaved={saved}
                    onDelete={() => remove(rule)}
                  />
                </li>
              ) : (
                <li
                  key={rule.id}
                  className={cn("flex items-start gap-2 py-3", dragging === index && "opacity-50")}
                  onDragOver={(e) => {
                    if (dragging === null) return;
                    e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging !== null) void reorder(dragging, index);
                    setDragging(null);
                  }}
                >
                  <button
                    type="button"
                    draggable={editing === null}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      setDragging(index);
                    }}
                    onDragEnd={() => setDragging(null)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp" && index > 0) {
                        e.preventDefault();
                        void reorder(index, index - 1);
                      } else if (e.key === "ArrowDown" && index < rules.length - 1) {
                        e.preventDefault();
                        void reorder(index, index + 1);
                      }
                    }}
                    aria-label={`Move rule ${index + 1} of ${rules.length}; drag, or use the up and down arrow keys`}
                    className="mt-0.5 cursor-grab rounded p-0.5 text-dark-5 hover:bg-gray-2 active:cursor-grabbing dark:text-dark-6 dark:hover:bg-dark-3"
                  >
                    <GripVertical size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(rule.id)}
                    aria-label={`Edit rule: ${rule.name}`}
                    className={cn("min-w-0 flex-1 text-left", !rule.enabled && "opacity-60")}
                  >
                    <RuleSentence rule={rule} />
                    <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">
                      {[
                        rule.enabled ? ruleUsedText(rule.hitCount) : rule.undoneAt ? "Undone" : "Off",
                        rule.origin && rule.origin !== "user" ? "Made by the assistant" : null,
                        rule.reason,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </button>
                  {ruleIsSuggestion(rule) ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded border border-stroke px-1.5 py-px text-[11px] text-dark dark:border-dark-3 dark:text-white">
                        Suggested by the assistant
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => void undo(rule)}>
                        Undo
                      </Button>
                    </div>
                  ) : null}
                  <label className="flex shrink-0 items-center gap-2 text-xs text-dark-5 dark:text-dark-6">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={() => void toggle(rule)}
                      aria-label={`${rule.enabled ? "Turn off" : "Turn on"} rule: ${rule.name}`}
                      className="h-4 w-4 accent-primary"
                    />
                    On
                  </label>
                </li>
              ),
            )}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-red">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
      {modal}
    </section>
  );
}
