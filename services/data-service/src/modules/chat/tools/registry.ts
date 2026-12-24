import { ledgerScoped } from "../../../lib/ledger-scope";
import {
  executeTripTool,
  tripProposalKinds,
  tripReadToolNames,
  tripToolDefinitions,
} from "./trip-tools";
import { ReviewService } from "../reviews.service";
import { executeRecordRepayments, recordRepaymentsDefinition } from "./repayment-tools";
import {
  MARK_KIND,
  executeReimbursementRead,
  reimbursementDefinitions,
  reimbursementProposalKinds,
  reimbursementReadToolNames,
} from "./reimbursement-tools";
import { type MarkPreview, markPreviewForModel } from "./reimbursement-actions";
import { sanitizeToolResult } from "./sanitize";
import { ChatActions } from "./actions";
import { workflowDefinitions, executeWorkflowTool } from "./workflow-tools";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  ChatContext,
  ChatError,
  ComponentBlock,
  idSchema,
  ToolResult,
} from "../contracts";
import { ToolDefinition } from "../providers/provider";
import { MailConnectionService } from "../mail/gmail";
import { executeMailTool, mailDefinitions, mailToolNames } from "./mail";
import { ApprovalService } from "../approvals.service";
import { TransactionActions, json } from "./transactions";
import { ReadTools, reimbursementFilterProperties } from "./read";
import { documentDefinitions, executeDocumentTool } from "./documents";
import { executeInstructionTool, instructionDefinitions, instructionToolNames } from "./instructions";
import { executeLedgerTool, ledgerDefinitions, ledgerToolNames } from "./ledger";
import { executeRuleTool, ruleDefinitions, ruleToolNames } from "./import-rules";
import {
  ComponentTools,
  componentForModel,
  showComponentDefinition,
} from "./components";
export const objectSchema = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({ type: "object", properties, required, additionalProperties: false });
const str = { type: "string" };
const range = {
  dateFrom: {
    type: "string",
    description: "Inclusive ISO timestamp with offset",
  },
  dateTo: {
    type: "string",
    description: "Exclusive ISO timestamp with offset",
  },
  currency: str,
  accountIdentifier: str,
  categoryId: str,
  search: str,
  includeInternal: { type: "boolean" },
  transactionIds: {
    type: "array",
    items: str,
    maxItems: 200,
    description: "Only these transactions, e.g. the ones a trip gap report names",
  },
};
/** A proposal shows the user one review link; the model gets the full preview to describe it (a summary for a batch of up to 500 rows). */
function proposalResult(proposal: {
  id: string;
  kind: string;
  preview: unknown;
  replaced?: string[];
}): ToolResult {
  const preview = (proposal.preview || {}) as {
    title?: string;
    changes?: unknown[];
  };
  const count = preview.changes?.length;
  return {
    blocks: [
      {
        type: "link",
        kind: "proposal",
        id: proposal.id,
        label:
          count !== undefined
            ? `Review ${count} transaction ${count === 1 ? "change" : "changes"}`
            : `Review: ${preview.title || "proposed change"}`,
      },
    ],
    model: {
      proposalId: proposal.id,
      status: "awaiting the user's approval in the interface",
      preview:
        proposal.kind === MARK_KIND
          ? json(markPreviewForModel(proposal.preview as unknown as MarkPreview))
          : proposal.preview,
      ...(proposal.replaced?.length
        ? {
            replacedProposalIds: proposal.replaced,
            replacedNote:
              "Your earlier pending proposals for the same records were closed as replaced by this one.",
          }
        : {}),
    },
  };
}
export function createToolRegistry(
  client: PrismaClient,
  options: { mail?: MailConnectionService } = {},
) {
  // Split parents stay out of every read the tools make (lib/ledger-scope.ts).
  const db = ledgerScoped(client);
  const mail = options.mail || new MailConnectionService(db);
  const read = new ReadTools(db);
  const components = new ComponentTools(db, read);
  const approvals = new ApprovalService(db, new ChatActions(db));
  const definitions: ToolDefinition[] = [
    {
      name: "get_context",
      description:
        "Get the signed-in user’s categories, accounts and current date. Visible only to you.",
      inputSchema: objectSchema({}),
    },
    {
      name: "spending_summary",
      description:
        "Calculate exact server-side spending, income and unallocated reimbursement totals grouped by category, merchant, account, UTC day or currency; currencies always remain separate. Use explicit date boundaries; no currency conversion. Visible only to you; use show_component to display results.",
      inputSchema: objectSchema(
        {
          ...range,
          groupBy: {
            enum: ["currency", "category", "merchant", "account", "day"],
          },
        },
        ["dateFrom", "dateTo"],
      ),
    },
    {
      name: "find_transactions",
      description:
        "Find a page of saved transactions with IDs for review or edit proposals: at most 100 per call (limit, default 30). Returns total (all matches) and nextOffset; call again with offset=nextOffset for the next page. Money out carries reimbursement: its state, and when owed who owes how much and what is repaid and left. Visible only to you; use show_component with transaction_list to display transactions.",
      inputSchema: objectSchema(
        {
          ...range,
          ...reimbursementFilterProperties,
          limit: { type: "integer", minimum: 1, maximum: 100 },
          offset: { type: "integer", minimum: 0 },
        },
        ["dateFrom", "dateTo"],
      ),
    },
    {
      name: "propose_transaction_edits",
      description:
        "Preview changes to saved transactions. Returns a proposal that ONLY the user can approve in the interface. Never assume approval. This includes reimbursement links: a saved money-in transaction (linkage type 'reimbursement') can pay back saved transactions (transactionId) or staged rows of any staged import (stagedDraftId + stagedRowId), and the preview shows every link it adds, removes or re-allocates. Only saved transactions can be edited here; when the reimbursement itself is a staged row, or the user must decide row by row, use request_transaction_review. Setting a category other than Internal also clears an automatic internal mark, and setting Internal adds the mark, unless you pass linkage; a mark the user set stays until you pass linkage null (when applying a submitted review, copy each changed row's linkage from its value, including null), and reimbursement links are kept. If the edit would change nothing, no proposal is made and you get an error: tell the user instead.",
      inputSchema: objectSchema(
        {
          edits: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: objectSchema(
              {
                id: str,
                patch: objectSchema({
                  label: { type: ["string", "null"] },
                  description: str,
                  date: str,
                  amountIn: { type: ["string", "null"] },
                  amountOut: { type: ["string", "null"] },
                  balance: { type: ["string", "null"] },
                  currency: str,
                  accountIdentifier: str,
                  categoryId: { type: ["string", "null"] },
                  linkage: {
                    type: ["object", "null"],
                    properties: {
                      type: { enum: ["internal", "reimbursement"] },
                      reimbursesAllocations: {
                        type: "array",
                        items: objectSchema(
                          {
                            transactionId: str,
                            stagedDraftId: str,
                            stagedRowId: str,
                            amount: { type: "number" },
                          },
                          ["amount"],
                        ),
                      },
                    },
                    required: ["type"],
                    additionalProperties: false,
                  },
                }),
              },
              ["id", "patch"],
            ),
          },
        },
        ["edits"],
      ),
    },
  ];
  definitions.push({
    name: "request_transaction_review",
    description:
      "Open an editable review (spreadsheet on web, cards on phone) ONLY when the user must decide or supply values row by row. If the user's request already determines the edits (e.g. 'mark all of these internal'), call propose_transaction_edits instead; approval is the user's check. Always pre-fill every change you can infer in suggestions so the user only adjusts. The review already displays its transactions: never also show them with show_component. For staged rows, suggestions and edits are saved to the staged import itself, the same rows its staged import page shows; saved transactions only change after approval; wait for the submitted review before proposing. It is also the only way to set reimbursement links on staged rows (a staged money-in row paying back saved or staged rows); update_staged_rows never changes links. A new user task supersedes pending reviews.",
    inputSchema: objectSchema(
      {
        title: {
          type: "string",
          maxLength: 120,
          description: "Short heading, e.g. 'BUS/MRT on card 4591'",
        },
        instructions: {
          type: "string",
          maxLength: 160,
          description:
            "Optional. One short sentence, only if the user must do something non-obvious. Omit otherwise.",
        },
        transactionIds: { type: "array", items: str, maxItems: 100 },
        stagedRowIds: { type: "array", items: str, maxItems: 100 },
        suggestions: {
          type: "array",
          maxItems: 100,
          description:
            "Pre-filled edits per row. Fields: label, description, date, categoryId (from get_context), accountIdentifier, amountIn, amountOut, currency, linkage ({type:'internal'} | {type:'reimbursement', reimbursesAllocations:[{transactionId | stagedDraftId+stagedRowId, amount}]} | null). Setting a category other than Internal also clears an automatic internal mark, and setting Internal adds it, unless you pass linkage; a mark the user set stays. A reimbursement row may pay back saved transactions or staged rows in any staged import; links are checked when saved (money in pays money out, no over-allocation), and imports linked to each other must be committed together with commit_drafts.",
          items: {
            type: "object",
            properties: {
              transactionId: str,
              stagedRowId: str,
              patch: { type: "object" },
              reason: {
                type: "string",
                maxLength: 200,
                description: "Short why, e.g. 'Matches her weekday commute'",
              },
              confidence: {
                type: "number",
                minimum: 0,
                maximum: 1,
                description: "Below 0.7 asks the user to check this row first",
              },
            },
            required: ["patch"],
          },
        },
      },
      ["title"],
    ),
  });
  definitions.push(showComponentDefinition);
  definitions.push(...documentDefinitions);
  definitions.push(...instructionDefinitions);
  definitions.push(...workflowDefinitions);
  definitions.push(...mailDefinitions);
  definitions.push(...ledgerDefinitions);
  definitions.push(...ruleDefinitions);
  definitions.push(...tripToolDefinitions);
  definitions.push(recordRepaymentsDefinition);
  definitions.push(...reimbursementDefinitions);
  async function execute(
    context: ChatContext,
    name: string,
    input: unknown,
  ): Promise<ToolResult> {
    if (name === "request_transaction_review") {
      const review = await new ReviewService(db).create(context, input);
      return {
        blocks: [{ type: "review", id: review.id, title: review.title }],
      };
    }
    if (name === "get_context") {
      z.object({}).strict().parse(input);
      return { blocks: [], model: json(await read.context(context.userId)) };
    }
    if (name === "spending_summary")
      return {
        blocks: [],
        model: json(await read.summary(context.userId, input)),
      };
    if (name === "find_transactions") {
      const page = await read.transactionPage(context.userId, input);
      const offset = (input as { offset?: number })?.offset || 0;
      const next = offset + page.rows.length;
      return {
        blocks: [],
        model: json({
          total: page.total,
          offset,
          nextOffset: next < page.total ? next : null,
          rows: page.rows.map(
            // The cards read these; reimbursement says the same with the amounts.
            ({
              reimbursable: _marked,
              reimbursableOwedBy: _owedBy,
              reimbursementResolvedAt: _resolvedAt,
              ...row
            }) => row,
          ),
        }),
      };
    }
    if (name === "record_repayments") {
      const outcome = await executeRecordRepayments(db, context, input, (action) =>
        approvals.proposeAction(context, action),
      );
      if (outcome.proposal) return proposalResult(outcome.proposal);
      return { blocks: outcome.blocks!, model: outcome.model };
    }
    if (reimbursementReadToolNames.includes(name))
      return {
        blocks: [],
        model: json(await executeReimbursementRead(db, context, input)),
      };
    const proposalKind =
      tripProposalKinds[name] || reimbursementProposalKinds[name];
    if (proposalKind) {
      const proposal = await approvals.proposeAction(context, {
        ...(input as object),
        kind: proposalKind,
      });
      return proposalResult(proposal);
    }
    if (name === "stage_trip_sheet") {
      const data = json(await executeTripTool(db, context, name, input)) as {
        drafts?: Array<{ draftId: string; currency: string; rowCount: number }>;
      };
      return {
        blocks: (data.drafts || []).map((draft) => ({
          type: "link" as const,
          kind: "draft" as const,
          id: draft.draftId,
          label: `Review ${draft.rowCount} staged ${draft.currency} cash rows`,
        })),
        model: data,
      };
    }
    if (tripReadToolNames.includes(name))
      return { blocks: [], model: json(await executeTripTool(db, context, name, input)) };
    if (name === "restage_draft" || name === "discard_draft") {
      const proposal = await approvals.proposeAction(context, {
        ...(input as object),
        kind: name,
      });
      return proposalResult(proposal);
    }
    if (ledgerToolNames.includes(name))
      return {
        blocks: [],
        model: json(await executeLedgerTool(db, context, name, input)),
      };
    if (ruleToolNames.includes(name))
      return {
        blocks: [],
        model: json(await executeRuleTool(db, context, name, input)),
      };
    if (name === "show_component") {
      const block = json(
        await components.show(context.userId, input),
      ) as unknown as ComponentBlock;
      return { blocks: [block], model: componentForModel(block, true) };
    }
    if (name === "propose_transaction_edits") {
      const raw = z
        .object({ edits: z.array(z.unknown()).min(1).max(100) })
        .strict()
        .parse(input);
      const proposal = await approvals.proposeAction(context, {
        kind: "edit_transactions",
        ...raw,
      });
      return proposalResult(proposal);
    }
    if (name === "propose_action") {
      const { action } = z
        .object({ action: z.unknown() })
        .strict()
        .parse(input);
      const proposal = await approvals.proposeAction(context, action);
      return proposalResult(proposal);
    }
    if (instructionToolNames.includes(name))
      return executeInstructionTool(db, context, name, input);
    if (documentDefinitions.some((d) => d.name === name)) {
      const data = json(await executeDocumentTool(db, context, name, input));
      if (name === "stage_rows")
        return {
          blocks: [
            {
              type: "link",
              kind: "draft",
              id: String((data as { id: string }).id),
              label: "Review staged import",
            },
          ],
          model: data,
        };
      return { blocks: [], model: data };
    }
    if (workflowDefinitions.some((d) => d.name === name)) {
      const data = await executeWorkflowTool(db, context, name, input);
      // Workflow results inform the model; the user only sees links and components.
      const blocks: ToolResult["blocks"] = [];
      if (
        (name === "stage_statement" || name === "add_staged_rows") &&
        data &&
        typeof data === "object" &&
        "id" in data
      )
        blocks.unshift({
          type: "link",
          kind: "draft",
          id: String(data.id),
          label: "Review staged import",
        });
      return { blocks, model: json(data) };
    }
    if (mailToolNames.includes(name))
      return {
        blocks: [],
        model: json(await executeMailTool(db, context, name, input, mail)),
      };
    throw new ChatError(400, "Tool is unavailable");
  }
  return {
    definitions,
    execute: async (context: ChatContext, name: string, input: unknown) =>
      sanitizeToolResult(await execute(context, name, input)) as ToolResult,
    approvals,
    components,
    isReadOnly: (name: string) =>
      [
        "get_context",
        "spending_summary",
        "find_transactions",
        "show_component",
        "read_attachment",
        "list_parsers",
        "list_staged_imports",
        "inspect_staged_import",
        "inspect_statement",
        "get_paylah_email_guide",
        "get_classification_guide",
        "search_paylah_emails",
        "find_similar_transactions",
        "get_reimbursement_candidates",
        "check_statement_totals",
        "list_import_rules",
        "test_import_rule",
        ...reimbursementReadToolNames,
        ...tripReadToolNames,
      ].includes(name),
  };
}
