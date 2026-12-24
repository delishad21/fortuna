/** A small stand-in for the server behind label-saving.spec.ts: it keeps labels and statuses, and records the calls that change them. */

const mrt = (id: string, date: string, route: string, amountOut: number) => ({
  id, date, description: `SIMPLYGO ${route}`, label: "MRT/Bus", amountIn: null, amountOut, currency: "SGD", time: null, externalId: null,
  category: { id: "transport", name: "Transport", color: "#3B82F6", icon: null }, account: "visa", accountId: "a1", cardId: null, imageId: null, card: null,
  entrySource: "assistant", reconciled: false, reviewStatus: "to_review", linkage: null, reviewReasons: ["ai_category"], reviewedAt: null,
  classification: null, decision: null, merchant: null, transactionType: null, questions: [] as any[], createdAt: "2026-11-14T00:00:00.000Z",
});

const draftRow = (id: string, rowIndex: number, description: string) => ({
  id, rowIndex, version: 1, selected: true, review: { needsReview: true, labelling: true }, proposals: [] as any[],
  currentPayload: { date: "2026-11-14", description, label: null as string | null, amountOut: 12, amountIn: null, categoryId: null as string | null, accountIdentifier: "visa" },
});

export function labelServer() {
  const entries = [
    mrt("e1", "2026-11-14", "SIMEI", 1.49),
    mrt("e2", "2026-11-13", "EXPO", 1.75),
    mrt("e3", "2026-11-12", "BEDOK", 1.09),
  ];
  const question = { id: "q1", field: "category", prompt: "What was this for?", options: [{ id: "work", label: "Work" }], allowOther: false };
  entries[2].questions = [question];
  const draft = { id: "d1", version: 1, status: "ready", mode: "main", sourceFilename: "nov.pdf", rows: [draftRow("r1", 0, "GRAB RIDE"), draftRow("r2", 1, "KOPITIAM")] };
  const categories = [
    { id: "transport", name: "Transport", color: "#3B82F6", icon: null },
    { id: "food", name: "Food", color: "#F59E0B", icon: null },
  ];
  /** Every change the app asked for, in order, as `operation id value`. */
  const changes: string[] = [];
  /** Labels are refused while this is set. */
  const state = { refuseLabels: false };
  const trip = { id: "t1", name: "Tokyo", baseCurrency: "SGD", startDate: "2026-11-01", endDate: "2026-11-30", role: "owner" };

  const answer = async (operation: string, args: any[] = []): Promise<any> => {
    switch (operation) {
      case "getCurrentUser": return { name: "Labels QA", username: "qa", baseCurrency: "SGD" };
      case "getWorkflowPreference": return { mode: "statements", chosen: true };
      case "getCategories": return categories;
      case "getAccounts": return [{ id: "a1", name: "DBS Visa", color: "#E2483D", archived: false, autoCreated: false, transactionCount: 3 }];
      case "getAccountNumbers": return [{ accountIdentifier: "visa", label: "DBS Visa", color: "#E2483D" }];
      case "getReviewQueue": {
        const waiting = entries.filter((e) => e.reviewStatus === "to_review");
        return { total: waiting.length, limit: 50, offset: 0, reasons: {}, groups: { needs_you: 0 }, newRules: [], transactions: structuredClone(waiting) };
      }
      case "updateTransaction": {
        const [id, body] = args;
        // Slow enough that a status call which didn't wait would arrive first.
        await new Promise((resolve) => setTimeout(resolve, 300));
        const [field] = Object.keys(body);
        if (field === "label" && state.refuseLabels) {
          changes.push(`refused ${id}`);
          throw new Error("The server is busy");
        }
        const entry = entries.find((e) => e.id === id)!;
        if (field === "label") entry.label = body.label;
        if (field === "categoryId") entry.category = categories.find((c) => c.id === body.categoryId) ?? (null as any);
        changes.push(`${field} ${id} ${body[field]}`);
        return entry;
      }
      case "setReviewEntriesStatus": {
        const [ids, status] = args;
        for (const entry of entries) if (ids.includes(entry.id)) entry.reviewStatus = status;
        changes.push(`${status} ${ids.join(",")}`);
        return { count: ids.length };
      }
      case "answerReviewQuestion": {
        entries.find((e) => e.id === args[0].transactionId)!.questions = [];
        changes.push(`answer ${args[0].transactionId} ${args[0].option}`);
        return {};
      }
      case "getAgentDrafts": return { drafts: [{ ...draft, _count: { rows: draft.rows.length } }] };
      case "getAgentDraft": return { draft: structuredClone(draft) };
      case "updateAgentDraftRow": {
        const [, rowId, patch] = args;
        await new Promise((resolve) => setTimeout(resolve, 300));
        const row = draft.rows.find((r) => r.id === rowId)!;
        if (patch.expectedVersion !== row.version) throw new Error("Draft row is stale");
        if (state.refuseLabels) {
          changes.push(`refused ${rowId}`);
          throw new Error("The server is busy");
        }
        Object.assign(row, { version: row.version + 1, currentPayload: patch.currentPayload ?? row.currentPayload, selected: patch.selected ?? row.selected });
        changes.push(`row ${rowId} ${row.currentPayload.label}`);
        return { row };
      }
      case "validateAgentDraftSelection": {
        changes.push(`validate ${draft.rows.map((r) => r.currentPayload.label).join("|")}`);
        return { valid: true, duplicates: [], validations: [{ draftId: "d1", filename: "nov.pdf", validation: { valid: true, confirmationToken: "token", summary: { selected: 2 } } }] };
      }
      case "commitAgentDraftSelection": {
        changes.push("commit");
        return {};
      }
      case "getTrips": return [trip];
      case "getTrip": return trip;
      case "getAvailableParsers": return [{ id: "trip_csv", name: "Trip CSV", description: "" }];
      case "getWallets": case "getTripFundings": case "getTripWalletSummaries": return [];
      case "commitReviewedTripImport": {
        changes.push(`trip import ${args[2].map((r: any) => r.label ?? "-").join("|")}`);
        return { importedSpendings: args[3].length };
      }
      default: return null;
    }
  };
  /** What reading a trip statement gives. */
  const parsed = {
    success: true,
    transactions: ["RAMEN YA", "7-ELEVEN"].map((description) => ({ date: "2026-11-05", description, amountOut: 9, amountIn: null, metadata: {} })),
  };
  return { answer, changes, state, entries, draft, parsed };
}
