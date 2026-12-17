/**
 * Puts labels that drifted from an instruction's wording back to it
 * ("Bus/MRT (Johan)", "MRT/BUS (Johan) " → the instruction's "MRT/Bus (Johan)"),
 * for entries in the account or card the instruction covers.
 *
 *   node dist/scripts/normalise-instruction-labels.js                         # plan only
 *   node dist/scripts/normalise-instruction-labels.js --apply                 # labels Fortuna set
 *   node dist/scripts/normalise-instruction-labels.js --apply --include-unattributed
 *   node dist/scripts/normalise-instruction-labels.js --revert                # undo every change it made
 *
 * Options: --since=YYYY-MM-DD (default 2026-11-01), --instruction=ID (default
 * every enabled account- or card-scoped instruction that quotes labels),
 * --user=ID.
 *
 * Never changes a label the user edited by hand (metadata.userEdits, a review
 * correction). A label set outside the audit trail (the apps, before they
 * recorded hand edits) is only listed, unless --include-unattributed. Each
 * change is kept in metadata.labelNormalised { from, to, instructionId, at },
 * which --revert puts back.
 */
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";
import {
  changesToApply,
  labelOrigin,
  quotedLabels,
  wordingFor,
  type AuditStep,
  type LabelChange,
} from "../modules/instructions/label-normalisation";
import { ANY_REVIEW } from "../lib/ledger-scope";

const arg = (name: string) => process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};

async function revert() {
  const rows = await prisma.transaction.findMany({
    where: { ...(arg("user") ? { userId: arg("user") } : {}), ...ANY_REVIEW, metadata: { path: ["labelNormalised"], not: Prisma.DbNull } },
    select: { id: true, label: true, metadata: true },
  });
  const reverted: string[] = [];
  const skipped: { id: string; label: string | null }[] = [];
  for (const row of rows) {
    const { labelNormalised, ...rest } = record(row.metadata);
    if (!labelNormalised) continue;
    // Changed again since: that label is someone's now.
    if (row.label !== labelNormalised.to) {
      skipped.push({ id: row.id, label: row.label });
      continue;
    }
    await prisma.transaction.update({
      where: { id: row.id },
      data: { label: labelNormalised.from, metadata: rest as Prisma.InputJsonValue },
    });
    reverted.push(row.id);
  }
  console.log(JSON.stringify({ mode: "revert", reverted: reverted.length, skipped }, null, 2));
}

async function main() {
  if (flag("revert")) return revert();
  const apply = flag("apply");
  const includeUnattributed = flag("include-unattributed");
  const since = new Date(`${arg("since") ?? "2026-11-01"}T00:00:00.000Z`);
  if (Number.isNaN(since.getTime())) throw new Error("--since must be YYYY-MM-DD");

  const instructions = await prisma.classificationInstruction.findMany({
    where: {
      enabled: true,
      scopeType: { in: ["account", "card"] },
      ...(arg("instruction") ? { id: arg("instruction") } : {}),
      ...(arg("user") ? { userId: arg("user") } : {}),
    },
  });
  const report = [];
  for (const instruction of instructions) {
    const wanted = quotedLabels(instruction.text);
    if (!wanted.length) continue;
    const rows = await prisma.transaction.findMany({
      where: {
        userId: instruction.userId,
        ...ANY_REVIEW,
        date: { gte: since },
        label: { not: null },
        ...(instruction.scopeType === "account" ? { accountId: instruction.accountId } : { cardId: instruction.cardId }),
      },
      select: { id: true, date: true, description: true, label: true, entrySource: true, metadata: true },
      orderBy: { date: "asc" },
    });
    const drifted = rows.filter((row) => wordingFor(row.label, wanted));
    const events = drifted.length
      ? await prisma.agentAuditEvent.findMany({
          where: { userId: instruction.userId, targetId: { in: drifted.map((row) => row.id) } },
          select: { targetId: true, toolName: true, beforeValue: true, afterValue: true },
          orderBy: { createdAt: "asc" },
        })
      : [];
    const changes: LabelChange[] = drifted.map((row) => {
      const audits: AuditStep[] = events
        .filter((event) => event.targetId === row.id)
        .map((event) => ({
          toolName: event.toolName,
          beforeLabel: record(event.beforeValue).label,
          afterLabel: record(event.afterValue).label,
          hasLabel: "label" in record(event.afterValue),
        }));
      return {
        id: row.id,
        date: row.date.toISOString().slice(0, 10),
        description: row.description,
        entrySource: row.entrySource,
        from: row.label!,
        to: wordingFor(row.label, wanted)!,
        origin: labelOrigin(row, audits),
      };
    });
    const chosen = changesToApply(changes, includeUnattributed);
    if (apply) {
      const at = new Date().toISOString();
      for (const change of chosen) {
        const row = drifted.find((item) => item.id === change.id)!;
        await prisma.transaction.update({
          where: { id: change.id },
          data: {
            label: change.to,
            metadata: {
              ...record(row.metadata),
              labelNormalised: { from: change.from, to: change.to, instructionId: instruction.id, at },
            } as Prisma.InputJsonValue,
          },
        });
      }
    }
    report.push({
      instructionId: instruction.id,
      labels: wanted,
      changed: apply ? chosen.length : 0,
      wouldChange: apply ? 0 : chosen.length,
      left: changes.filter((change) => !chosen.includes(change)),
      changes: chosen,
    });
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "plan", since: since.toISOString().slice(0, 10), includeUnattributed, report }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
