import assert from "node:assert/strict";
import test from "node:test";
import { draftTableRows, selectedRowIndices, withNewCategory, type Draft } from "./draftReviewRows";
import { isOpenDraft, stagedReviewHref, stagedSummary } from "../../lib/stagedDrafts";

/**
 * Two drafts shaped like the ones staged in December 2026 (status "review",
 * rows half-labelled): edited rows carry their edits in currentPayload, with
 * the same keys and linkage kinds as the live rows, and a version per row.
 */
const fixture = (): Draft[] => [
  {
    id: "draft-uob",
    status: "review",
    version: 14,
    sourceFilename: "UOB One Nov 2026.pdf",
    expiresAt: "2026-12-19T14:42:11.049Z",
    rows: [
      {
        id: "row-uob-0",
        rowIndex: 0,
        version: 3,
        selected: true,
        reviewStatus: "edited",
        currentPayload: {
          date: "2026-11-02T00:00:00.000Z",
          description: "GRAB* A-8XK2 SINGAPORE",
          label: "Grab to work",
          categoryId: "cat-transport",
          amountIn: null,
          amountOut: 14.6,
          currency: "SGD",
          accountIdentifier: "UOB One 1234",
          accountNumber: "1234",
          linkage: null,
          metadata: { page: 1 },
        },
        proposals: [],
        review: { labelling: false },
      },
      {
        id: "row-uob-1",
        rowIndex: 1,
        version: 1,
        selected: false,
        reviewStatus: "original",
        currentPayload: {
          date: "2026-11-01T00:00:00.000Z",
          description: "NTUC FAIRPRICE",
          amountOut: 42.1,
          accountIdentifier: "UOB One 1234",
          metadata: {},
        },
        proposals: [],
        review: { labelling: true },
      },
      {
        id: "row-uob-2",
        rowIndex: 2,
        version: 5,
        selected: true,
        reviewStatus: "edited",
        currentPayload: {
          date: "2026-11-02T00:00:00.000Z",
          description: "PAYNOW FROM J TAN",
          label: "Dinner split",
          amountIn: 30,
          amountOut: null,
          accountIdentifier: "UOB One 1234",
          linkage: { type: "reimbursement", leftoverCategoryId: null, reimbursesAllocations: [] },
          suggestedLabel: "Dinner",
          suggestionApplied: true,
          suggestionSource: "history",
          suggestionConfidence: 0.8,
          metadata: {},
        },
        proposals: [],
        review: { labelling: false },
      },
    ],
  },
  {
    id: "draft-dbs",
    status: "review",
    version: 9,
    sourceFilename: "DBS Multiplier Nov 2026.pdf",
    expiresAt: "2026-12-19T14:42:11.049Z",
    rows: [
      {
        id: "row-dbs-0",
        rowIndex: 0,
        version: 2,
        selected: true,
        reviewStatus: "edited",
        currentPayload: {
          date: "2026-11-02T00:00:00.000Z",
          description: "TOP-UP TO PAYLAH",
          label: "PayLah top-up",
          categoryId: null,
          amountOut: 50,
          currency: "SGD",
          accountIdentifier: "DBS Multiplier 5678",
          linkage: { type: "internal", autoDetected: false },
          metadata: {},
        },
        proposals: [{ id: "p1", status: "rejected", proposedLabel: "Transfer" }],
        review: { labelling: false },
      },
    ],
  },
];

test("every staged row shows with its saved edits", () => {
  const drafts = fixture();
  const rows = draftTableRows(drafts);
  const stored = drafts.flatMap((draft) => draft.rows);
  assert.equal(rows.length, stored.length);
  assert.deepEqual(
    new Set(rows.map((item) => item.row.id)),
    new Set(stored.map((row) => row.id)),
  );
  for (const { row, transaction } of rows) {
    const payload = row.currentPayload;
    for (const key of ["label", "categoryId", "amountIn", "amountOut", "currency", "accountIdentifier", "accountNumber", "linkage"]) {
      if (key in payload) assert.deepEqual((transaction as any)[key], payload[key], `${row.id} ${key}`);
    }
    assert.equal(transaction.date, String(payload.date).slice(0, 10));
    assert.equal(transaction.description, payload.description);
    assert.equal(transaction.metadata?.reviewStatus, row.reviewStatus);
  }
  // The row objects (ids and versions) are the stored ones, so saves check the right version.
  const byId = new Map(rows.map((item) => [item.row.id, item.row]));
  for (const row of stored) assert.equal(byId.get(row.id)?.version, row.version);
});

test("the selection is exactly the stored one", () => {
  const rows = draftTableRows(fixture());
  const selected = [...selectedRowIndices(rows)].map((index) => rows[index].row.id).sort();
  assert.deepEqual(selected, ["row-dbs-0", "row-uob-0", "row-uob-2"]);
});

test("rows are ordered by date, then file, then row number", () => {
  const rows = draftTableRows(fixture());
  assert.deepEqual(
    rows.map((item) => item.row.id),
    ["row-uob-1", "row-dbs-0", "row-uob-0", "row-uob-2"],
  );
});

test("a category created for a row keeps the row's other edits", () => {
  const row = fixture()[0].rows[0];
  const next = withNewCategory(row.currentPayload, "cat-new");
  assert.deepEqual(next, { ...row.currentPayload, categoryId: "cat-new" });
  // The stored payload is not changed in place.
  assert.equal(row.currentPayload.categoryId, "cat-transport");
});

test("a category created for a marked row clears the internal or reimbursement marking", () => {
  const [uob, dbs] = fixture();
  assert.equal(withNewCategory(dbs.rows[0].currentPayload, "cat-new").linkage, null);
  assert.equal(withNewCategory(uob.rows[2].currentPayload, "cat-new").linkage, null);
  const reimbursed = { label: "Lunch", linkage: { type: "reimbursed", reimbursedByAllocations: [] } };
  assert.deepEqual(withNewCategory(reimbursed, "cat-new").linkage, reimbursed.linkage);
});

test("To review counts staged rows and opens them by id", () => {
  const drafts = [
    { id: "a", status: "review", _count: { rows: 300 }, reviewSummary: { total: 300 } },
    { id: "b", status: "review", _count: { rows: 62 } },
    { id: "c", status: "committed", _count: { rows: 10 } },
  ];
  const open = drafts.filter(isOpenDraft);
  assert.deepEqual(open.map((draft) => draft.id), ["a", "b"]);
  assert.equal(stagedSummary(open).text, "362 rows in 2 statements");
  assert.equal(stagedReviewHref(["a", "b"]), "/review/staged?drafts=a,b");
});
