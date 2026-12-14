import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changesToApply, labelKey, labelOrigin, quotedLabels, wordingFor, type LabelChange } from "./label-normalisation";

const simplygo =
  "For SimplyGo journey statements, journeys between Simei, Townsville, and AMK are usually Madeline's. Exact duplicate journeys mean Johan and Madeline were together and each took the same ride (one journey for each). Use labels “MRT/Bus (Madeline)” for Madeline's journeys and “MRT/Bus (Johan)” for Johan's.";
const wanted = quotedLabels(simplygo);

describe("an instruction's label wording", () => {
  it("reads the labels the instruction quotes", () => {
    assert.deepEqual(wanted, ["MRT/Bus (Madeline)", "MRT/Bus (Johan)"]);
    assert.deepEqual(quotedLabels('Label it "Lunch" or “Dinner”'), ["Lunch", "Dinner"]);
  });

  it("maps the variants seen in the ledger to the instruction's wording", () => {
    assert.equal(wordingFor("Bus/MRT (Johan)", wanted), "MRT/Bus (Johan)");
    assert.equal(wordingFor("Bus/MRT (Madeline)", wanted), "MRT/Bus (Madeline)");
    assert.equal(wordingFor("MRT/BUS (Johan) ", wanted), "MRT/Bus (Johan)");
    assert.equal(wordingFor("mrt / bus ( johan )", wanted), "MRT/Bus (Johan)");
  });

  it("leaves exact, unrelated and other people's labels alone", () => {
    assert.equal(wordingFor("MRT/Bus (Johan)", wanted), null);
    assert.equal(wordingFor("BUS/MRT", wanted), null, "the UOB charge's label isn't a journey's");
    assert.equal(wordingFor("Bus/MRT (Ken)", wanted), null);
    assert.equal(wordingFor("Me", wanted), null);
    assert.equal(wordingFor(null, wanted), null);
    assert.notEqual(labelKey("MRT/Bus (Johan)"), labelKey("MRT/Bus (Madeline)"));
  });
});

describe("who set a label", () => {
  const created = (label: string | null) => ({ toolName: "create_transaction", beforeLabel: undefined, afterLabel: label, hasLabel: true });
  const reviewed = { toolName: "mark_reviewed", beforeLabel: undefined, afterLabel: undefined, hasLabel: false };

  it("Fortuna, when its own write set the current label", () => {
    assert.equal(labelOrigin({ label: "MRT/BUS (Johan) ", metadata: {} }, [created("MRT/BUS (Johan) "), reviewed]), "fortuna");
    assert.equal(
      labelOrigin({ label: "Bus/MRT (Johan)", metadata: {} }, [
        created(null),
        { toolName: "update_transaction", beforeLabel: null, afterLabel: "Bus/MRT (Johan)", hasLabel: true },
      ]),
      "fortuna",
    );
  });

  it("by hand, when the entry records the user's edit or a correction", () => {
    assert.equal(labelOrigin({ label: "Bus/MRT (Johan)", metadata: { userEdits: { fields: ["label"] } } }, [created("Bus/MRT (Johan)")]), "edited_by_hand");
    assert.equal(labelOrigin({ label: "Bus/MRT (Johan)", metadata: { classification: { decidedBy: "correction" } } }, []), "edited_by_hand");
  });

  it("unattributed, when nothing audited set it, or a review tool did", () => {
    // 11 Dec: created without a label, labelled later where nothing was recorded.
    assert.equal(labelOrigin({ label: "Bus/MRT (Johan)", metadata: {} }, [created(null), reviewed]), "unattributed");
    // 25 Nov Lakeside: created as “Me”, now “MRT/BUS (Johan) ”.
    assert.equal(labelOrigin({ label: "MRT/BUS (Johan) ", metadata: {} }, [created("Me"), reviewed]), "unattributed");
    assert.equal(
      labelOrigin({ label: "Bus/MRT (Johan)", metadata: {} }, [
        created(null),
        { toolName: "correct_transaction", beforeLabel: null, afterLabel: "Bus/MRT (Johan)", hasLabel: true },
      ]),
      "unattributed",
    );
  });

  it("applies only Fortuna's labels unless unattributed ones are asked for", () => {
    const change = (origin: LabelChange["origin"]): LabelChange => ({ id: origin, date: "2026-12-11", description: "", entrySource: "assistant", from: "a", to: "b", origin });
    const all = [change("fortuna"), change("edited_by_hand"), change("unattributed")];
    assert.deepEqual(changesToApply(all, false).map((item) => item.id), ["fortuna"]);
    assert.deepEqual(changesToApply(all, true).map((item) => item.id), ["fortuna", "unattributed"]);
  });
});
