import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { cleanupUnusedImages } from "../images/image-store";
import { HermesWorkflowService } from "./hermes-workflow.service";
import { saveDraftRowImage, setDraftRowMerchantLogo } from "./draft-row-images";

const actor = { actorType: "user" as const };
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
).toString("base64");

const row = (description: string, amountOut: number) => ({
  date: "2026-12-08",
  description,
  label: description,
  amountOut,
  currency: "SGD",
  accountIdentifier: "CITI-4105",
});

test("a staged row's image is kept until commit and carried to its transaction", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "fortuna-draft-images-"));
      const previousDir = process.env.IMAGE_STORAGE_DIR;
      process.env.IMAGE_STORAGE_DIR = dir;
      process.env.COMMIT_TOKEN_SECRET = "draft-images-test-secret-at-least-32-characters";
      try {
        const user = await db.user.create({ data: { username: `draft-images-${Math.random()}` } });
        const other = await db.user.create({ data: { username: `draft-images-other-${Math.random()}` } });
        await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "CITI-4105" } });
        const foreign = await db.storedImage.create({
          data: { userId: other.id, contentType: "image/png", sizeBytes: 1, sha256: "other", storagePath: "x.png" },
        });
        const draft = await db.importDraft.create({
          data: {
            userId: user.id,
            mode: "main",
            parserId: "generic_csv",
            sourceFilename: "DEMO statement - delete me.csv",
            sourceSha256: `sha-${Math.random()}`,
            status: "review",
            expiresAt: new Date("2099-01-01"),
            rows: {
              create: [row("McDonalds 930193", 11.25), row("SHOPEE SG MP", 38.4), row("UNIQLO ION", 59.8), row("CHAGEE", 6.8)].map(
                (payload, rowIndex) => ({ rowIndex, parsedPayload: payload, currentPayload: payload, reviewStatus: "accepted" }),
              ),
            },
          },
          include: { rows: { orderBy: { rowIndex: "asc" } } },
        });
        const [mcd, shopee, uniqlo, chagee] = draft.rows;

        // Only the owner's open main-ledger rows take images.
        await assert.rejects(saveDraftRowImage(other.id, draft.id, mcd.id, { base64: PNG }, actor), /not found/);
        const saved = await saveDraftRowImage(user.id, draft.id, mcd.id, { base64: PNG }, actor);
        const setPayload = async (target: typeof mcd, extra: Record<string, unknown>) => {
          const current = await db.importDraftRow.findUniqueOrThrow({ where: { id: target.id } });
          await HermesWorkflowService.updateRow(
            user.id,
            draft.id,
            target.id,
            { expectedVersion: current.version, currentPayload: { ...(current.currentPayload as object), ...extra } },
            actor,
          );
        };
        await setPayload(mcd, { imageId: saved.imageId, imageSource: "manual" });
        await setPayload(shopee, { imageId: null, imageSource: "manual" });
        await setPayload(uniqlo, { imageId: foreign.id, imageSource: "manual" });

        // The hourly sweep leaves an image an open staged row uses.
        await cleanupUnusedImages(db, new Date(Date.now() + 2 * 60 * 60 * 1000));
        assert.ok(await db.storedImage.findUnique({ where: { id: saved.imageId } }));

        // "No logo for this merchant" from a staged row applies to the merchant.
        const cleared = await setDraftRowMerchantLogo(user.id, draft.id, chagee.id, null, actor);
        assert.equal(cleared.imageId, null);
        const merchant = await db.merchantLogo.findUniqueOrThrow({
          where: { userId_merchantKey: { userId: user.id, merchantKey: cleared.merchantKey } },
        });
        assert.equal(merchant.status, "cleared");

        const selection = await HermesWorkflowService.prepareSelection(user.id, [draft.id], actor);
        assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
        const [result] = await HermesWorkflowService.commitDrafts(
          user.id,
          selection.validations.map(({ draftId, validation }) => ({
            draftId,
            confirmationToken: (validation as any).confirmationToken,
          })),
          true,
          actor,
        );
        const committed = await db.transaction.findMany({
          where: { userId: user.id, importBatchId: result.batchId as string },
          orderBy: { amountOut: "asc" },
        });
        const by = (description: string) => committed.find((t) => t.description === description)!;
        assert.equal(by("McDonalds 930193").imageId, saved.imageId);
        assert.equal(by("McDonalds 930193").imageSource, "manual");
        // Removed by hand: no image, and the logo job leaves it alone.
        assert.equal(by("SHOPEE SG MP").imageId, null);
        assert.equal(by("SHOPEE SG MP").imageSource, "manual");
        // Someone else's image id is not carried over.
        assert.equal(by("UNIQLO ION").imageId, null);
        assert.equal(by("UNIQLO ION").imageSource, null);
        assert.equal(by("CHAGEE").imageSource, null);
      } finally {
        if (previousDir === undefined) delete process.env.IMAGE_STORAGE_DIR;
        else process.env.IMAGE_STORAGE_DIR = previousDir;
        await rm(dir, { recursive: true, force: true });
      }
    }),
  ));
