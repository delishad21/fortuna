import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { imageBytesFromInput, saveImage } from "../images/image-store";
import { clearMerchantLogo, setMerchantLogo } from "../merchant-logos/merchant-logos.service";
import { audit, type Actor } from "./hermes-workflow.service";

/**
 * Images of staged rows, before they are transactions. The image is stored
 * here and its id goes on the row's payload (imageId, imageSource), which the
 * commit carries over to the transaction. An image on an open draft's row is
 * kept by the unused-image sweep (see images/image-store.ts).
 */

type Db = Prisma.TransactionClient;

const fail = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};

/** The row of a main-ledger draft that can still be edited. */
async function openRow(db: Db, userId: string, draftId: string, rowId: string) {
  const row = await db.importDraftRow.findFirst({
    where: { id: rowId, draftId, draft: { userId } },
    include: { draft: { select: { status: true, mode: true } } },
  });
  if (!row) return fail(404, "Draft row not found");
  if (["committed", "discarded", "expired"].includes(row!.draft.status))
    return fail(409, "This draft is closed or expired");
  if (row!.draft.mode !== "main") return fail(400, "Images are for rows of a bank statement, not trip imports");
  return row!;
}

/** Stores an uploaded image for a staged row; the caller puts its id on the row. */
export async function saveDraftRowImage(
  userId: string,
  draftId: string,
  rowId: string,
  input: { base64?: string; url?: string },
  actor: Actor,
) {
  return prisma.$transaction(async (tx) => {
    await openRow(tx, userId, draftId, rowId);
    const { bytes, sourceUrl } = await imageBytesFromInput(input);
    const image = await saveImage(tx, userId, bytes, { sourceUrl });
    await audit(tx, userId, actor, {
      toolName: "save_draft_row_image",
      targetType: "import_draft_row",
      targetId: rowId,
      afterValue: { imageId: image.id },
    });
    return { imageId: image.id, imageUrl: `/api/images/${image.id}` };
  });
}

/**
 * The logo of a staged row's merchant from a website, or none (null), for all
 * of that merchant's entries with an automatic logo, as on a saved
 * transaction. The caller puts the logo on the row.
 */
export async function setDraftRowMerchantLogo(
  userId: string,
  draftId: string,
  rowId: string,
  domain: string | null,
  actor: Actor,
) {
  return prisma.$transaction(
    async (tx) => {
      const row = await openRow(tx, userId, draftId, rowId);
      const payload = (row.currentPayload || {}) as Record<string, unknown>;
      const categoryId = typeof payload.categoryId === "string" ? payload.categoryId : null;
      const category = categoryId
        ? await tx.category.findFirst({ where: { id: categoryId, userId }, select: { name: true } })
        : null;
      const sample = {
        description: String(payload.description || ""),
        label: typeof payload.label === "string" ? payload.label : null,
        categoryName: category?.name ?? null,
      };
      const result = domain
        ? await setMerchantLogo(tx, userId, sample, { domain })
        : await clearMerchantLogo(tx, userId, sample);
      await audit(tx, userId, actor, {
        toolName: domain ? "set_merchant_logo" : "clear_merchant_logo",
        targetType: "import_draft_row",
        targetId: rowId,
        afterValue: { merchantKey: result.merchantKey, imageId: result.imageId, transactions: result.transactions },
      });
      return result;
    },
    { timeout: 60000 },
  );
}

/**
 * After a commit: the image a staged row was given (by hand, or its merchant's
 * logo) on the transaction it became. Ids that aren't the user's images are
 * left out.
 */
export async function applyDraftRowImages(
  db: Db,
  userId: string,
  rows: Array<{ payload: Record<string, any>; transactionId: string | undefined }>,
) {
  const wanted = rows.filter(
    ({ payload, transactionId }) =>
      transactionId && (payload.imageSource === "manual" || (payload.imageSource === "auto" && payload.imageId)),
  );
  if (!wanted.length) return 0;
  const ids = [...new Set(wanted.map(({ payload }) => payload.imageId).filter((id): id is string => typeof id === "string"))];
  const owned = new Set(
    (await db.storedImage.findMany({ where: { id: { in: ids }, userId }, select: { id: true } })).map((image) => image.id),
  );
  let applied = 0;
  for (const { payload, transactionId } of wanted) {
    const imageId = typeof payload.imageId === "string" && owned.has(payload.imageId) ? payload.imageId : null;
    if (payload.imageSource === "auto") {
      if (!imageId) continue;
      await db.transaction.update({
        where: { id: transactionId, userId },
        data: {
          imageId,
          imageSource: "auto",
          ...(typeof payload.logoMerchantKey === "string"
            ? { logoMerchantKey: payload.logoMerchantKey, logoCheckedAt: new Date() }
            : {}),
        },
      });
    } else {
      // Set or removed by hand: the merchant-logo job leaves it alone.
      if (payload.imageId && !imageId) continue;
      await db.transaction.update({ where: { id: transactionId, userId }, data: { imageId, imageSource: "manual" } });
    }
    applied++;
  }
  return applied;
}
