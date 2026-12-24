import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "./test-harness";
import { withDatabase } from "../../lib/database-context";
import { createToolRegistry } from "./tools/registry";
import { confirmRepayment, setReimbursable } from "../reimbursements/reimbursables.service";

const actor = { actorType: "test" as const };

async function seed(db: PrismaClient) {
  const user = await db.user.create({ data: { username: `owed-chat-${Math.random()}` } });
  const conversation = await db.chatConversation.create({ data: { userId: user.id } });
  const run = await db.chatRun.create({
    data: { userId: user.id, conversationId: conversation.id, idempotencyKey: "one", provider: "codex", model: "gpt-6-luna", effort: "low", status: "awaiting_confirmation" },
  });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS-1" } });
  const paylah = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "8888880012044058" } });
  await db.financialAccount.update({ where: { id: paylah.accountId! }, data: { name: "Paylah" } });
  const row = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-09-01"), description: "BUS/MRT", accountIdentifier: "DBS-1", reviewStatus: "reviewed", ...data } as never,
    });
  const ride = (day: number, amountOut: number, more: Record<string, unknown> = {}) =>
    row({ date: new Date(Date.UTC(2026, 8, day)), label: `Madeline ride ${day}`, amountOut, ...more });
  const repayment = (data: Record<string, unknown>) => row({ linkage: { type: "reimbursement" }, ...data });
  const context = { userId: user.id, runId: run.id, conversationId: conversation.id };
  const tools = createToolRegistry(db);
  const call = async (name: string, input: unknown) => (await tools.execute(context, name, input)) as any;
  const propose = async (name: string, input: unknown) => {
    const result = await call(name, input);
    const proposal = await db.chatActionProposal.findUniqueOrThrow({ where: { id: result.blocks[0].id } });
    return { result, proposal, preview: proposal.preview as any };
  };
  const approve = (id: string) => tools.approvals.decideAction(user.id, id, "approve");
  return { user, conversation, row, ride, repayment, tools, call, propose, approve };
}

const inDb = (work: (db: PrismaClient) => Promise<void>) => () => withChatDb((db) => withDatabase(db, () => work(db)));
const reasons = (preview: any) => Object.fromEntries(preview.skipped.map((row: any) => [row.id, row.reason]));

test("marking what isn't reimbursed: one card with the total, who owes it and what is skipped, and her unused money", inDb(async (db) => {
  const { user, conversation, row, ride, repayment, propose, approve } = await seed(db);
  const rides = [await ride(1, 1.5), await ride(2, 2.25), await ride(3, 3)];
  const repaid = await ride(4, 1.1);
  const partly = await ride(5, 4);
  const alices = await ride(6, 5);
  const nameless = await ride(7, 1.2);
  const lent = await ride(8, 10);
  const same = await ride(9, 2);
  const internal = await ride(9, 7, { linkage: { type: "internal" } });
  const later = await ride(20, 100);
  // The rest of her repayment was given a category, so the tab doesn't list it as unused.
  const category = await db.category.create({ data: { userId: user.id, name: "Income", color: "#111111" } });
  const paid = await repayment({ date: new Date("2026-09-10"), description: "PAYNOW FROM MADELINE TAN", amountIn: 20 });
  await setReimbursable(user.id, { ids: [partly.id, same.id], owedBy: "Madeline" }, actor);
  await setReimbursable(user.id, { ids: [alices.id], owedBy: "Alice" }, actor);
  await setReimbursable(user.id, { ids: [nameless.id] }, actor);
  await setReimbursable(user.id, { ids: [lent.id], owedBy: "Madeline", amount: 4 }, actor);
  await confirmRepayment(user.id, { transactionId: paid.id, links: [{ transactionId: repaid.id, amount: 1.1 }, { transactionId: partly.id, amount: 1 }], remainderCategoryId: category.id }, actor);
  await row({ description: "Lunch", amountOut: 9 });

  const { result, proposal, preview } = await propose("propose_reimbursable", { action: "mark", search: { query: "Madeline", dateTo: "2026-09-10" }, owedBy: "madeline" });
  assert.equal(proposal.kind, "mark_reimbursable");
  assert.equal(preview.title, "Mark 4 expenses as owed by Madeline");
  assert.deepEqual(preview.rows.map((r: any) => r.id), [...rides, nameless].map((r) => r.id));
  assert.deepEqual(preview.totals, [{ currency: "SGD", amount: 7.95 }]);
  assert.deepEqual(preview.people, [{ name: "Madeline", currency: "SGD", owed: 7.95, items: 4 }]);
  assert.equal(preview.detail, "SGD 7.95 owed · 6 skipped");
  const why = reasons(preview);
  assert.equal(why[repaid.id], "Repaid already");
  assert.equal(why[partly.id], "Partly repaid already");
  assert.equal(why[alices.id], "Already owed by Alice, SGD 5.00");
  assert.equal(why[lent.id], "Already owed by Madeline, SGD 4.00");
  assert.equal(why[same.id], "Marked like this already");
  assert.equal(why[internal.id], "An internal transfer can't be reimbursable");
  assert.equal(why[later.id], undefined);
  assert.deepEqual(preview.unusedRepayments.map((r: any) => [r.id, r.name, r.unused, r.rows]), [[paid.id, "Madeline", 17.9, 4]]);
  // The assistant gets a summary: counts, reasons and the unused money, not every row's detail.
  const model = result.model.preview;
  assert.equal(model.rowCount, 4);
  assert.equal(model.skipped.count, 6);
  assert.equal(model.unusedRepayments[0].unused, 17.9);
  assert.equal(model.rows, undefined);
  // Nothing is written until the user approves.
  assert.equal(await db.transaction.count({ where: { userId: user.id, reimbursable: true, reimbursableOwedBy: "Madeline" } }), 3);

  assert.equal((await approve(proposal.id)).status, "applied");
  const saved = await db.transaction.findMany({ where: { id: { in: [...rides, nameless].map((r) => r.id) } } });
  assert.ok(saved.every((r) => r.reimbursable && r.reimbursableOwedBy === "Madeline" && Number(r.reimbursableAmount) === Number(r.amountOut)));
  assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: alices.id } })).reimbursableOwedBy, "Alice");
  const messages = await db.chatMessage.findMany({ where: { conversationId: conversation.id } });
  assert.match(JSON.stringify(messages), /Changes applied: Mark 4 expenses as owed by Madeline/);
}));

test("changeExisting and includeRepaid put those rows on the card, saying what each was", inDb(async (db) => {
  const { user, ride, repayment, propose, approve } = await seed(db);
  const alices = await ride(1, 10);
  const repaid = await ride(2, 4);
  const paid = await repayment({ date: new Date("2026-09-10"), description: "MADELINE", amountIn: 4 });
  await setReimbursable(user.id, { ids: [alices.id], shares: [{ name: "Alice", amount: 3 }, { name: "Bob", amount: 2 }] }, actor);
  await setReimbursable(user.id, { ids: [repaid.id], owedBy: "Alice" }, actor);
  await confirmRepayment(user.id, { transactionId: paid.id, links: [{ transactionId: repaid.id, amount: 4 }] }, actor);
  const { result, proposal, preview } = await propose("propose_reimbursable", { action: "mark", ids: [alices.id, repaid.id], owedBy: "Madeline", changeExisting: true, includeRepaid: true });
  assert.deepEqual(preview.rows[0].before.shares.map((s: any) => [s.name, s.owed]), [["Alice", 3], ["Bob", 2]]);
  assert.equal(preview.rows[1].repaid, 4);
  assert.match(result.model.preview.replacesExisting, /2 of these rows/);
  assert.equal((await approve(proposal.id)).status, "applied");
  assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: alices.id } })).reimbursableOwedBy, "Madeline");
}));

test("several people with their own amounts, then a new person, then unmarked", inDb(async (db) => {
  const { user, row, propose, approve, call } = await seed(db);
  const dinner = await row({ description: "DINNER", amountOut: 80 });
  const cheap = await row({ description: "SNACK", amountOut: 20 });
  const split = await propose("propose_reimbursable", { action: "mark", ids: [dinner.id, cheap.id], shares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25, note: "drinks" }] });
  assert.equal(split.preview.title, "Mark 1 expense as owed by Alice and Bob");
  assert.deepEqual(split.preview.people.map((p: any) => [p.name, p.owed]), [["Alice", 30], ["Bob", 25]]);
  assert.match(reasons(split.preview)[cheap.id], /at most the expense/);
  assert.equal((await approve(split.proposal.id)).status, "applied");
  const shares = await db.reimbursableShare.findMany({ where: { transactionId: dinner.id }, orderBy: { position: "asc" } });
  assert.deepEqual(shares.map((s) => [s.name, Number(s.amount), s.note]), [["Alice", 30, null], ["Bob", 25, "drinks"]]);

  // Several people: change_person leaves it alone and says why.
  await assert.rejects(() => call("propose_reimbursable", { action: "change_person", ids: [dinner.id], owedBy: "Carol" }), /Owed by several people/);
  await setReimbursable(user.id, { ids: [cheap.id], amount: 5 }, actor);
  const person = await propose("propose_reimbursable", { action: "change_person", ids: [cheap.id], owedBy: "Carol" });
  assert.equal(person.preview.title, "Change who owes 1 expense to Carol");
  assert.equal(person.preview.rows[0].owed, 5);
  assert.equal((await approve(person.proposal.id)).status, "applied");

  const unmark = await propose("propose_reimbursable", { action: "unmark", ids: [dinner.id, cheap.id] });
  assert.equal(unmark.preview.detail, "SGD 60.00 no longer owed");
  assert.equal((await approve(unmark.proposal.id)).status, "applied");
  assert.equal(await db.transaction.count({ where: { userId: user.id, reimbursable: true } }), 0);
}));

test("a card whose rows changed since is refused as stale, and refreshing it re-checks every row", inDb(async (db) => {
  const { user, ride, propose, approve, tools } = await seed(db);
  const [a, b, c] = [await ride(1, 1), await ride(2, 2), await ride(3, 3)];
  await setReimbursable(user.id, { ids: [c.id], owedBy: "Alice" }, actor);
  const { proposal } = await propose("propose_reimbursable", { action: "mark", ids: [a.id, b.id, c.id], owedBy: "Madeline" });
  await setReimbursable(user.id, { ids: [b.id], owedBy: "Bob" }, actor);
  assert.equal((await approve(proposal.id)).status, "stale");
  assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: a.id } })).reimbursable, false);
  const fresh = await tools.approvals.refreshAction(user.id, proposal.id);
  assert.deepEqual((fresh.preview as any).rows.map((r: any) => r.id), [a.id]);
  assert.deepEqual(Object.keys(reasons(fresh.preview)).sort(), [b.id, c.id].sort());
  // Deleted since: stale too.
  await db.transaction.delete({ where: { id: a.id } });
  assert.equal((await approve(fresh.id)).status, "stale");
}));

test("a batch of 500 goes on one card; 501 is refused with the count", inDb(async (db) => {
  const { user, row, propose, approve, call } = await seed(db);
  const many = (count: number, from: number) =>
    db.transaction.createMany({
      data: Array.from({ length: count }, (_, i) => ({ userId: user.id, date: new Date(Date.UTC(2026, 0, 1 + ((from + i) % 200))), description: `BUS ${from + i}`, label: "Madeline bus", amountOut: 1.01, accountIdentifier: "DBS-1", reviewStatus: "reviewed" })),
    });
  await many(500, 0);
  const { result, proposal, preview } = await propose("propose_reimbursable", { action: "mark", search: { query: "Madeline bus" }, owedBy: "Madeline" });
  assert.equal(preview.rows.length, 500);
  assert.deepEqual(preview.totals, [{ currency: "SGD", amount: 505 }]);
  assert.ok(JSON.stringify(result.model).length < 6000, "the assistant's copy stays small");
  assert.equal((await approve(proposal.id)).status, "applied");
  assert.equal(await db.transaction.count({ where: { userId: user.id, reimbursable: true } }), 500);
  await row({ label: "Madeline bus", amountOut: 1 });
  await assert.rejects(() => call("propose_reimbursable", { action: "unmark", search: { query: "Madeline bus" } }), /matches 501 transactions/);
}));

test("another user's rows are refused, by the read and by both proposals", inDb(async (db) => {
  const mine = await seed(db);
  const theirs = await seed(db);
  const ride = await theirs.ride(1, 5);
  const paid = await theirs.repayment({ description: "MADELINE", amountIn: 5 });
  await setReimbursable(theirs.user.id, { ids: [ride.id], owedBy: "Madeline" }, actor);
  await assert.rejects(() => mine.call("propose_reimbursable", { action: "mark", ids: [ride.id] }), new RegExp(`No such transactions: ${ride.id}`));
  await assert.rejects(() => mine.call("propose_repayment_change", { changes: [{ action: "link", transactionId: paid.id }] }), /No such transactions/);
  await assert.rejects(() => mine.call("propose_repayment_change", { changes: [{ action: "resolve", transactionIds: [ride.id] }] }), /No such transactions/);
  await assert.rejects(() => mine.call("get_reimbursements", { view: "matches", transactionId: paid.id }), /not found/i);
  assert.deepEqual((await mine.call("get_reimbursements", {})).model.people, []);
  assert.equal(await db.chatActionProposal.count({ where: { userId: mine.user.id } }), 0);
}));

test("find_transactions and transaction_list filter by reimbursement state and by who owes it, and rows carry it", inDb(async (db) => {
  const { user, row, ride, repayment, call } = await seed(db);
  const unmarked = await ride(1, 1);
  const open = await ride(2, 2);
  const partly = await ride(3, 3);
  const repaid = await ride(4, 4);
  const dinner = await row({ date: new Date("2026-09-05"), description: "DINNER", amountOut: 50 });
  const closed = await ride(6, 6);
  const paid = await repayment({ date: new Date("2026-09-10"), description: "MADELINE", amountIn: 25 });
  await setReimbursable(user.id, { ids: [open.id, partly.id, repaid.id, closed.id], owedBy: "Madeline" }, actor);
  await setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Madeline", amount: 10 }, { name: "Alice", amount: 20 }] }, actor);
  await confirmRepayment(user.id, { transactionId: paid.id, links: [{ transactionId: partly.id, amount: 1 }, { transactionId: repaid.id, amount: 4 }, { transactionId: dinner.id, amount: 10 }] }, actor);
  await db.transaction.update({ where: { id: closed.id }, data: { reimbursementResolvedAt: new Date() } });
  const range = { dateFrom: "2026-09-01T00:00:00Z", dateTo: "2026-10-01T00:00:00Z" };
  const find = async (filters: object) => (await call("find_transactions", { ...range, ...filters })).model;
  const idsOf = (page: any) => page.rows.map((r: any) => r.id).sort();
  const sorted = (...rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
  assert.deepEqual(idsOf(await find({ reimbursement: ["not_marked"] })), sorted(unmarked));
  assert.deepEqual(idsOf(await find({ reimbursement: ["open"] })), sorted(open));
  assert.deepEqual(idsOf(await find({ reimbursement: ["open", "partly_repaid"] })), sorted(open, partly, dinner));
  assert.deepEqual(idsOf(await find({ reimbursement: ["resolved"] })), sorted(closed));
  assert.deepEqual(idsOf(await find({ search: "Madeline", reimbursement: ["not_marked", "open", "partly_repaid"] })), sorted(unmarked, open, partly));
  // Her share of the dinner is paid; Alice's isn't.
  assert.deepEqual(idsOf(await find({ owedBy: "madeline", reimbursement: ["open", "partly_repaid"] })), sorted(open, partly));
  assert.deepEqual(idsOf(await find({ owedBy: "Madeline", reimbursement: ["repaid"] })), sorted(repaid, dinner));
  assert.deepEqual(idsOf(await find({ owedBy: "Alice" })), sorted(dinner));
  assert.equal((await find({ owedBy: "Madeline", limit: 1 })).total, 5);
  await assert.rejects(() => find({ owedBy: "Madeline", reimbursement: ["not_marked"] }), /name no one/);

  const page = await find({});
  const state = (id: string) => page.rows.find((r: any) => r.id === id);
  assert.deepEqual(state(unmarked.id).reimbursement, { state: "not_marked" });
  assert.deepEqual(state(partly.id).reimbursement.shares.map(({ shareId: _id, ...s }: any) => s), [{ name: "Madeline", owed: 3, repaid: 1, left: 2 }]);
  assert.equal(state(paid.id).reimbursement, undefined);
  assert.equal("reimbursableOwedBy" in state(partly.id), false);

  const list = await call("show_component", { component: "transaction_list", title: "Not paid back", filters: { ...range, reimbursement: ["open"], owedBy: "Madeline" } });
  assert.deepEqual(list.blocks[0].rows.map((r: any) => r.id), [open.id]);
  assert.equal(list.blocks[0].rows[0].reimbursement.left, 2);
  assert.deepEqual(list.model.firstRows[0].reimbursement.state, "open");
  await assert.rejects(() => call("show_component", { component: "summary_tiles", title: "x", filters: { ...range, reimbursement: ["open"] } }), /transaction_list only/);
}));

test("get_reimbursements: totals per person, one person's items, unnamed ones and unused money", inDb(async (db) => {
  const { user, row, ride, repayment, call, tools } = await seed(db);
  assert.equal(tools.isReadOnly("get_reimbursements"), true);
  const a = await ride(1, 10);
  const b = await ride(2, 5);
  const loose = await ride(3, 7);
  const dinner = await row({ description: "DINNER", amountOut: 50 });
  const nobody = await row({ description: "TAXI", amountOut: 12 });
  await ride(4, 99, { reviewStatus: "to_review" });
  const paid = await repayment({ date: new Date("2026-09-10"), description: "FROM MADELINE", amountIn: 30 });
  await setReimbursable(user.id, { ids: [a.id, b.id], owedBy: "Madeline" }, actor);
  await setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Madeline", amount: 10 }, { name: "Alice", amount: 20 }] }, actor);
  await setReimbursable(user.id, { ids: [nobody.id] }, actor);
  await confirmRepayment(user.id, { transactionId: paid.id, links: [{ transactionId: a.id, amount: 4 }] }, actor);
  const all = (await call("get_reimbursements", {})).model;
  assert.deepEqual(all.people, [
    { name: "Madeline", currency: "SGD", items: 3, owed: 25, repaid: 4, left: 21 },
    { name: "Alice", currency: "SGD", items: 1, owed: 20, repaid: 0, left: 20 },
  ]);
  assert.equal(all.unnamed[0].left, 12);
  assert.deepEqual(all.unusedMoneyIn.rows.map((r: any) => [r.transactionId, r.unused]), [[paid.id, 26]]);
  const hers = (await call("get_reimbursements", { person: "madeline", limit: 2 })).model;
  assert.equal(hers.totals[0].left, 21);
  assert.equal(hers.items.total, 3);
  assert.equal(hers.items.nextOffset, 2);
  assert.ok(hers.items.rows.every((r: any) => r.shareId && r.transactionId));
  assert.equal(hers.repaymentsWithUnusedMoney[0].unused, 26);
  assert.deepEqual(hers.notMarkedButNamingThem.newest.map((r: any) => r.transactionId), [loose.id]);
  const unnamed = (await call("get_reimbursements", { person: null })).model;
  assert.deepEqual(unnamed.items.rows.map((r: any) => r.transactionId), [nobody.id]);
  await assert.rejects(() => call("get_reimbursements", { transactionId: paid.id }), /go with view matches/);
}));

test("repayments: see the match, link it, unlink it, set the rest, leave for later, say it isn't one", inDb(async (db) => {
  const { user, ride, repayment, row, call, propose, approve } = await seed(db);
  const a = await ride(1, 10);
  const b = await ride(2, 5);
  await setReimbursable(user.id, { ids: [a.id, b.id], owedBy: "Madeline" }, actor);
  const paid = await repayment({ date: new Date("2026-09-10"), description: "FROM MADELINE", amountIn: 12 });
  const income = await db.category.create({ data: { userId: user.id, name: "Income", color: "#111111" } });
  const matches = (await call("get_reimbursements", { view: "matches", transactionId: paid.id })).model;
  assert.equal(matches.available, 12);
  assert.equal(matches.items.total, 2);
  assert.ok(matches.fortunaProposes.paysBack.length);

  // Left out, the links are Fortuna's match, kept with the proposal.
  const proposed = await propose("propose_repayment_change", { changes: [{ action: "link", transactionId: paid.id }] });
  assert.equal(proposed.proposal.kind, "change_repayments");
  assert.deepEqual((proposed.proposal.arguments as any).changes[0].links.map((l: any) => l.transactionId), matches.fortunaProposes.paysBack.map((l: any) => l.transactionId));
  assert.equal(await db.reimbursementLink.count({ where: { userId: user.id } }), 0, "the preview writes nothing");
  assert.equal(await db.agentAuditEvent.count({ where: { userId: user.id, toolName: "confirm_reimbursement_links" } }), 0);

  // The user's own choice replaces the open card.
  const own = await propose("propose_repayment_change", { changes: [{ action: "link", transactionId: paid.id, links: [{ transactionId: a.id, amount: 8 }], categoryId: income.id }] });
  assert.deepEqual(own.result.model.replacedProposalIds, [proposed.proposal.id]);
  const [item] = own.preview.items;
  assert.deepEqual([item.lines[0].id, item.lines[0].amount, item.lines[0].note], [a.id, 8, "2.00 still owed"]);
  assert.ok(item.notes.includes("The other SGD 4.00 counts as Income"));
  assert.equal(own.preview.detail, "SGD 8.00 linked to 1 expense");
  assert.equal((await approve(own.proposal.id)).status, "applied");
  assert.deepEqual((await db.reimbursementLink.findMany({ where: { userId: user.id } })).map((l) => [l.expenseTransactionId, Number(l.amount)]), [[a.id, 8]]);

  const other = await row({ date: new Date("2026-09-11"), description: "SALARY MADELINE", amountIn: 100 });
  const later = await repayment({ date: new Date("2026-09-12"), description: "SOMEONE", amountIn: 3, reviewStatus: "to_review" });
  const several = await propose("propose_repayment_change", {
    changes: [
      { action: "unlink", transactionId: paid.id },
      { action: "set_rest", transactionId: paid.id, categoryId: null },
      { action: "not_repayment", transactionId: other.id, categoryId: income.id },
      { action: "later", transactionId: later.id },
      { action: "resolve", transactionIds: [b.id] },
    ],
  });
  assert.equal(several.preview.title, "5 repayment changes");
  assert.equal(several.preview.items[0].lines[0].id, a.id);
  assert.ok(several.preview.items[3].notes.includes("Marked reviewed"));
  assert.equal((await approve(several.proposal.id)).status, "applied");
  assert.equal(await db.reimbursementLink.count({ where: { userId: user.id } }), 0);
  const saved = async (id: string) => db.transaction.findUniqueOrThrow({ where: { id } });
  assert.equal((await saved(paid.id)).reimbursementRemainderCategoryId, null);
  assert.ok((await saved(other.id)).repaymentSuggestionDismissedAt);
  assert.equal((await saved(other.id)).categoryId, income.id);
  assert.equal((await saved(later.id)).reviewStatus, "reviewed");
  assert.ok((await saved(b.id)).reimbursementResolvedAt);
  await assert.rejects(() => call("propose_repayment_change", { changes: [{ action: "resolve", transactionIds: [b.id] }] }), /would change nothing/);
  await assert.rejects(() => call("propose_repayment_change", { changes: [{ action: "link", transactionId: other.id }] }), /no proposed match/);
}));

test("a person paid back their share: recorded with Undo, and undone from the chat; a card overtaken by another link is stale", inDb(async (db) => {
  const { user, conversation, ride, repayment, propose, approve, call } = await seed(db);
  const a = await ride(1, 10);
  await setReimbursable(user.id, { ids: [a.id], owedBy: "Madeline" }, actor);
  const share = (await call("get_reimbursements", { person: "Madeline" })).model.items.rows[0];
  const card = await propose("propose_repayment_change", { changes: [{ action: "paid_back", transactionId: a.id, shareId: share.shareId }] });
  assert.equal(card.preview.title, "Madeline paid back SGD 10.00");
  assert.match(card.preview.items[0].notes[0], /Recorded as money in on Paylah/);
  assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);
  assert.equal((await approve(card.proposal.id)).status, "applied");
  const shown = (await db.chatMessage.findMany({ where: { conversationId: conversation.id } })).flatMap((m) => m.blocks as any[]).filter((b) => b.type === "repayments");
  assert.equal(shown.length, 1);
  await assert.rejects(() => call("propose_repayment_change", { changes: [{ action: "paid_back", transactionId: a.id, shareId: share.shareId }] }), /nothing left/);

  const undo = await propose("propose_repayment_change", { changes: [{ action: "undo_recorded", batchId: shown[0].batchId }] });
  assert.equal(undo.preview.items[0].lines.length, 1);
  assert.equal((await approve(undo.proposal.id)).status, "applied");
  assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);
  const after = (await db.chatMessage.findMany({ where: { conversationId: conversation.id } })).flatMap((m) => m.blocks as any[]).filter((b) => b.type === "repayments");
  assert.equal(after[0].undone, true);

  const paid = await repayment({ date: new Date("2026-09-10"), description: "FROM MADELINE", amountIn: 10 });
  const second = await repayment({ date: new Date("2026-09-11"), description: "FROM MADELINE", amountIn: 10 });
  const link = await propose("propose_repayment_change", { changes: [{ action: "link", transactionId: paid.id, links: [{ transactionId: a.id, amount: 10 }] }] });
  await confirmRepayment(user.id, { transactionId: second.id, links: [{ transactionId: a.id, amount: 6 }] }, actor);
  assert.equal((await approve(link.proposal.id)).status, "stale");
}));
