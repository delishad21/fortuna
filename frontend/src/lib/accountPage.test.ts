import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountRowSummary,
  draftOf,
  draftProblem,
  groupAccounts,
  ruleSentence,
  rulesFor,
  runSaveSteps,
  saveSteps,
  type SaveStep,
} from "./accountPage";
import type { Account } from "./accountTypes";
import type { TransactionSource } from "./sourceTypes";
import type { SimplyGoCardRow } from "./simplygo";

const account = (over: Partial<Account> = {}): Account => ({
  id: "uob",
  name: "UOB One Card",
  institution: "UOB",
  type: "credit_card",
  color: "#5750F1",
  archived: false,
  autoCreated: false,
  autoCreatedFrom: null,
  imageId: null,
  imageUrl: null,
  identifiers: [{ id: "i1", identifier: "UOB ONE CARD 4265-8812" }],
  cards: [{ id: "c1", accountId: "uob", last4: "8812", network: "visa", nickname: null, imageId: null, imageUrl: null }],
  transactionCount: 54,
  statementCycle: { closingDay: 6, latestClosing: "2026-12-06", nextClosing: "2027-01-06", statements: 3, label: "" },
  ...over,
});

const source = (over: Partial<TransactionSource> = {}): TransactionSource => ({
  id: "s1",
  kind: "email",
  name: null,
  accountId: "uob",
  cardId: "c1",
  account: { id: "uob", name: "UOB One Card", type: "credit_card", color: "#5750F1" },
  card: { id: "c1", last4: "8812", nickname: null, network: "visa" },
  senders: ["unialerts@uobgroup.com"],
  subjectPatterns: [],
  textPatterns: [],
  identifiers: ["card ending 8812"],
  channel: "main",
  enabled: true,
  notes: null,
  reportCount: 3,
  ...over,
});

const sgCard = (over: Partial<SimplyGoCardRow> = {}): SimplyGoCardRow => ({
  id: "sg1",
  kind: "emv",
  label: "Card ••8812",
  maskedPan: null,
  last4: "8812",
  wallet: false,
  present: true,
  excluded: false,
  link: { accountId: "uob", accountName: "UOB One Card", cardId: "c1", cardLabel: "Visa ·· 8812" },
  suggestion: null,
  ...over,
});

test("accounts are grouped by type, with new ones to confirm first and archived ones last", () => {
  const list = groupAccounts([
    account({ id: "a", name: "Maribank Savings", type: "savings" }),
    account({ id: "b", name: "Citi Rewards" }),
    account({ id: "c", name: "PayLah", type: "other" }),
    account({ id: "d", name: "Card ending 7710", autoCreated: true }),
    account({ id: "e", name: "Old", archived: true }),
  ]);
  assert.deepEqual(list.toConfirm.map((a) => a.id), ["d"]);
  assert.deepEqual(list.groups.map((g) => [g.title, g.accounts.map((a) => a.id)]), [
    ["Credit cards", ["b"]],
    ["Bank accounts", ["a"]],
    ["Wallets and other", ["c"]],
  ]);
  assert.deepEqual(list.archived.map((a) => a.id), ["e"]);
});

test("a row says how its entries arrive, and phone notifications don't count", () => {
  const a = account({ cards: [...account().cards, { ...account().cards[0], id: "c2", last4: "3407", nickname: "Mum" }] });
  assert.equal(accountRowSummary(a, [source()], [sgCard()]), "••8812, ••3407 (Mum) · statement closes ~6th · alert emails · SimplyGo");
  const bare = account({ cards: [], statementCycle: null });
  assert.equal(accountRowSummary(bare, [source({ kind: "notification" })]), "UOB");
  assert.equal(accountRowSummary(bare, [], [sgCard()]), "Journeys from SimplyGo");
});

test("rules for an account include its cards' rules and its statement identifiers", () => {
  const base = { name: "r", enabled: true, matchType: "description_contains" as const, matchValue: "BUS/MRT", markInternal: true };
  const rules = [
    { ...base, id: "card", cardId: "c1", card: { id: "c1", last4: "8812" } },
    { ...base, id: "account", accountId: "uob" },
    { ...base, id: "identifier", accountIdentifier: "UOB ONE CARD 4265-8812" },
    { ...base, id: "other", accountId: "dbs" },
    { ...base, id: "undone", accountId: "uob", undoneAt: "2026-12-01" },
  ];
  assert.deepEqual(rulesFor(rules, account()).map((r) => r.id), ["card", "account", "identifier"]);
  assert.equal(ruleSentence(rules[0]), "Description has BUS/MRT on ••8812 → Internal");
  assert.equal(
    ruleSentence({ ...base, id: "x", markInternal: false, matchType: "always", setCategoryName: "Subscriptions", setLabel: "Netflix" }),
    'Everything → Subscriptions, label "Netflix"',
  );
});

test("an untouched page saves nothing", () => {
  const a = account();
  assert.deepEqual(saveSteps(a, [source()], [sgCard()], draftOf(a, [source()], [sgCard()])), []);
});

test("one Save makes every change on the page, in order", () => {
  const a = account();
  const draft = draftOf(a, [source()], [sgCard()]);
  draft.name = "UOB One";
  draft.cards[0].nickname = "Main";
  draft.cards.push({ id: "new:1", last4: "1234", network: "", nickname: "" });
  draft.senders[0].channel = "backup";
  draft.senders.push({ id: "new:2", senders: "alerts@uob.com", cardId: "new:1", identifiers: "", channel: "main", enabled: true });
  draft.identifiers[0].removed = true;
  draft.identifiers.push({ id: "new:3", identifier: "4265-1234" });
  draft.simplyGo.sg1 = "new:1";
  assert.equal(draftProblem(draft), null);
  const steps = saveSteps(a, [source()], [sgCard()], draft);
  assert.deepEqual(steps.map((s) => s.op), [
    "updateAccount",
    "removeIdentifier",
    "addIdentifier",
    "updateCard",
    "addCard",
    "updateSource",
    "createSource",
    "linkSimplyGo",
  ]);
});

test("steps on a card added on the page get its new id", async () => {
  const seen: SaveStep[] = [];
  await runSaveSteps(
    [
      { op: "addCard", key: "new:1", input: { last4: "1234", network: null, nickname: null } },
      { op: "createSource", input: { kind: "email", accountId: "uob", cardId: "new:1", senders: ["a@b.com"] } },
      { op: "linkSimplyGo", id: "sg1", link: { action: "link", cardId: "new:1" } },
    ],
    async (step) => {
      seen.push(step);
      if (step.op === "addCard") return { cardId: "card-9" };
    },
  );
  assert.equal(seen[1].op === "createSource" && seen[1].input.cardId, "card-9");
  assert.deepEqual(seen[2].op === "linkSimplyGo" && seen[2].link, { action: "link", cardId: "card-9" });
});

test("a failing step stops Save and says the ones before it were kept", async () => {
  await assert.rejects(
    runSaveSteps(
      [
        { op: "deleteCard", id: "c1" },
        { op: "deleteSource", id: "s1" },
      ],
      async (step) => {
        if (step.op === "deleteSource") throw new Error("Source not found");
      },
    ),
    /Source not found \(the changes before it were saved\)/,
  );
});

test("the page won't save what the server would refuse", () => {
  const a = account();
  const draft = draftOf(a, [source()], []);
  draft.senders[0].senders = "sg.com.transitlink";
  assert.match(draftProblem(draft)!, /isn't an email address/);
  draft.senders[0].senders = "unialerts@uobgroup.com";
  draft.cards[0].removed = true;
  assert.match(draftProblem(draft)!, /card you're removing/);
  draft.cards[0].removed = false;
  draft.cards[0].last4 = "12";
  assert.match(draftProblem(draft)!, /last 4 digits/);
});
