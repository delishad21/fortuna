import type { TemplateSpecInput } from "./templates";

/**
 * The layouts twee's bank_alerts.py read (twee-bank-alerts 0.3, 14 Dec 2026),
 * as templates: DBS/POSB, PayLah!, UOB (declines skipped), MariBank and Citi.
 * Each user gets them on first use, active and trusted, so day one costs no
 * AI. A seed that stops matching is relearned like any other template.
 *
 * Nothing here is the user's: no card numbers or accounts. Alerts that name
 * no card (PayLah, MariBank's repayment) are booked through the sender's
 * source in Settings › Accounts & cards.
 */

export type SeedTemplate = { key: string; senders: string[]; spec: TemplateSpecInput };

const MONEY = "(?:S\\$|[A-Z]{3}|\\$)\\s?\\d[\\d,]*(?:\\.\\d+)?|\\d[\\d,]*(?:\\.\\d+)?\\s?[A-Z]{3}";
const DBS = ["ibanking.alert@dbs.com", "dbsalert@dbs.com"];
const PAYLAH = ["paylah.alert@dbs.com"];
const UOB = ["unialerts@uobgroup.com"];
const MARI = ["notifications@maribank.sg"];
const CITI = ["alerts@citibank.com.sg"];

const dbsFields = {
  money: ["Amount", "Payment Amount"],
  datetime: ["Date\\s*(?:&|and)\\s*Time"],
  from: ["From"],
  to: ["To"],
  reference: ["Transaction Ref"],
};
const dbsAccount = "(?:Your\\s+)?(?<account>.+?)\\s*\\(?\\s*(?:A/C\\s*)?ending";
const kindIs = (words: string) => `We refer to (?:your |a |an )?.{0,60}?(?:${words}).{0,40}?\\s+(?:transaction\\s+)?dated\\b`;
const CARD_BILL = { reason: "credit card bill payment", when: "credit\\s*cards?" };

export const SEED_TEMPLATES: SeedTemplate[] = [
  // ── DBS / POSB ──────────────────────────────────────────────────────────
  {
    key: "dbs_atm_withdrawal",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "atm_withdrawal",
      priority: 20,
      match: { all: ["was withdrawn using your"] },
      pattern: `cash amount of\\s+(?<money>${MONEY})\\s+was withdrawn using your (?<account>.+?card) ending (?<last4>\\d{4})\\s+on\\s+(?<date>\\d{1,2} [A-Za-z]{3}\\w*(?: \\d{4})?) at (?<time>\\d{1,2}:\\d{2})`,
      direction: "out",
      merchant: "Cash withdrawal",
      description: "Cash withdrawal, {account} ending {last4}",
      accountName: "{account}",
    },
  },
  {
    key: "dbs_paynow_in",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "paynow_in",
      priority: 20,
      match: { all: ["You have received .{0,40}via\\s+PayNow"] },
      pattern: `You have received\\s+(?<money>${MONEY})\\s+via\\s+(?<via>.+?)\\s+on\\s+(?<datetime>.+?SGT|\\d.+?\\d{2}:\\d{2})`,
      fields: { from: ["From"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "in",
      merchant: "{from}",
      last4From: "to",
    },
  },
  {
    key: "dbs_transfer_in",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "transfer_in",
      priority: 19,
      match: { all: ["You have received .{0,40}via\\s"], none: ["via\\s+PayNow"] },
      pattern: `You have received\\s+(?<money>${MONEY})\\s+via\\s+(?<via>.+?)\\s+on\\s+(?<datetime>.+?SGT|\\d.+?\\d{2}:\\d{2})`,
      fields: { from: ["From"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "in",
      merchant: "{from}",
      last4From: "to",
    },
  },
  {
    key: "dbs_card_purchase",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "card_purchase",
      priority: 10,
      match: { all: ["card transaction"] },
      pattern: `^(?:.*?From:\\s*${dbsAccount})?`,
      fields: dbsFields,
      direction: "out",
      merchant: "{to}",
      last4From: "from",
      accountName: "{account}",
    },
  },
  {
    key: "dbs_nets_payment",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "nets_payment",
      priority: 9,
      match: { all: ["nets scan"], none: ["card transaction"] },
      pattern: `^(?:.*?From:\\s*${dbsAccount})?`,
      fields: dbsFields,
      direction: "out",
      merchant: "{to}",
      last4From: "from",
      accountName: "{account}",
    },
  },
  {
    key: "dbs_bill_payment",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "bill_payment",
      priority: 8,
      match: { all: ["bill payment"], none: ["card transaction", "nets scan"] },
      pattern: `^(?:.*?From:\\s*${dbsAccount})?`,
      fields: dbsFields,
      direction: "out",
      merchant: "{to}",
      last4From: "from",
      accountName: "{account}",
      internal: CARD_BILL,
      transactionType: "bill",
    },
  },
  {
    key: "dbs_paynow_out",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "paynow_out",
      priority: 7,
      match: { all: [kindIs("paynow")], none: ["card transaction", "nets scan", "bill payment"] },
      pattern: `^(?:.*?From:\\s*${dbsAccount})?`,
      fields: dbsFields,
      direction: "out",
      merchant: "{to}",
      last4From: "from",
      accountName: "{account}",
    },
  },
  {
    key: "dbs_fast_out",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "fast_out",
      priority: 6,
      match: { all: [kindIs("fast|funds transfer|giro")], none: ["card transaction", "nets scan", "bill payment"] },
      pattern: `^(?:.*?From:\\s*${dbsAccount})?`,
      fields: dbsFields,
      direction: "out",
      merchant: "{to}",
      last4From: "from",
      accountName: "{account}",
      internal: CARD_BILL,
    },
  },
  {
    key: "dbs_notice",
    senders: DBS,
    spec: {
      bank: "DBS",
      kind: "notice",
      priority: -10,
      match: {
        any: [
          "manage (?:card )?alerts?",
          "alert (?:settings|preferences)",
          "alerts? (?:has|have) been (?:updated|changed|activated|deactivated|added|removed)",
          "notification (?:settings|preferences)",
          "edocument",
          "e-?statements? (?:is|are) ready",
          "ready for viewing",
        ],
        none: ["Amount\\s*:"],
      },
      skip: "DBS notice or alert settings",
    },
  },

  // ── PayLah! ─────────────────────────────────────────────────────────────
  {
    key: "paylah_top_up",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "top_up",
      priority: 10,
      match: { all: [kindIs("top[\\s-]?up")] },
      fields: { money: ["Amount"], datetime: ["Date\\s*(?:&|and)\\s*Time"], from: ["From"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "in",
      merchant: "{from}",
      description: "Top up wallet from my account ({from})",
      accountName: "PayLah! Wallet",
      internal: { reason: "PayLah top-up from your bank account" },
    },
  },
  {
    key: "paylah_max_out",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "max_out",
      priority: 10,
      match: { all: [kindIs("max(?:ed)?[\\s-]?out|send[\\s-]?back")] },
      fields: { money: ["Amount"], datetime: ["Date\\s*(?:&|and)\\s*Time"], from: ["From"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "out",
      merchant: "{to}",
      description: "Max out: send back to my account ({to})",
      accountName: "PayLah! Wallet",
      internal: { reason: "PayLah max-out to your bank account" },
    },
  },
  {
    key: "paylah_qr_payment",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "qr_payment",
      priority: 5,
      match: { all: [kindIs("scan\\s*&\\s*pay|scan and pay")] },
      fields: { money: ["Amount"], datetime: ["Date\\s*(?:&|and)\\s*Time"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "out",
      merchant: "{to}",
      accountName: "PayLah! Wallet",
    },
  },
  {
    key: "paylah_paynow_out",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "paynow_out",
      priority: 4,
      match: { all: [kindIs("paynow")], none: ["scan\\s*&\\s*pay"] },
      fields: { money: ["Amount"], datetime: ["Date\\s*(?:&|and)\\s*Time"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "out",
      merchant: "{to}",
      accountName: "PayLah! Wallet",
    },
  },
  {
    key: "paylah_transfer_out",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "transfer_out",
      priority: 3,
      match: { all: [kindIs("paylah!? transfer")], none: ["top[\\s-]?up", "max(?:ed)?[\\s-]?out", "scan\\s*&\\s*pay"] },
      fields: { money: ["Amount"], datetime: ["Date\\s*(?:&|and)\\s*Time"], to: ["To"], reference: ["Transaction Ref"] },
      direction: "out",
      merchant: "{to}",
      accountName: "PayLah! Wallet",
    },
  },
  {
    key: "paylah_notice",
    senders: PAYLAH,
    spec: {
      bank: "PayLah!",
      kind: "notice",
      priority: -10,
      match: { any: ["manage notifications?", "settings"], none: [kindIs("[a-z!]+")] },
      skip: "PayLah notice",
    },
  },

  // ── UOB ─────────────────────────────────────────────────────────────────
  {
    key: "uob_declined",
    senders: UOB,
    spec: {
      bank: "UOB",
      kind: "declined",
      priority: 50,
      match: {
        any: [
          "\\b(?:was|were|has been|have been|is|been)\\s+declined\\b",
          "\\bdeclined (?:transaction|due to|because)\\b",
          "\\btransaction declined\\b",
          "\\bunsuccessful transaction\\b",
        ],
      },
      // No money moved: the card was refused. The retry, if any, is its own alert.
      skip: "UOB declined transaction",
    },
  },
  {
    key: "uob_reversal",
    senders: UOB,
    spec: {
      bank: "UOB",
      kind: "reversal",
      priority: 20,
      match: { all: ["has been reversed"] },
      pattern: `A transaction of\\s+(?<money>.+?)\\s+made with your UOB card ending (?<last4>\\d{4})\\s+on\\s+(?<datetime>.+?)\\s+at\\s+(?<merchant>.+?)\\s+has been reversed`,
      direction: "in",
      accountName: "UOB Card",
      transactionType: "refund",
    },
  },
  {
    key: "uob_card_transit",
    senders: UOB,
    spec: {
      bank: "UOB",
      kind: "card_transit",
      priority: 15,
      match: { all: ["\\sat\\s+BUS\\s*/\\s*MRT\\b"] },
      pattern: `A transaction of\\s+(?<money>.+?)\\s+was made with your UOB Card ending (?<last4>\\d{4})\\s+on\\s+(?<date>\\S+)\\s+at\\s+(?<merchant>BUS\\s*/\\s*MRT)`,
      direction: "out",
      accountName: "UOB Card",
      coversDayBefore: true,
      // The next morning's charge for the day before; SimplyGo's journeys are the entries.
      skip: "UOB BUS/MRT charge: SimplyGo holds the journeys",
    },
  },
  {
    key: "uob_card_purchase",
    senders: UOB,
    spec: {
      bank: "UOB",
      kind: "card_purchase",
      priority: 10,
      match: { all: ["was made with your UOB Card ending"] },
      pattern: `A transaction of\\s+(?<money>.+?)\\s+was made with your UOB Card ending (?<last4>\\d{4})\\s+on\\s+(?<date>\\S+)\\s+at\\s+(?<merchant>.+?)\\.?\\s+If unauthori[sz]ed`,
      direction: "out",
      accountName: "UOB Card",
    },
  },
  {
    key: "uob_notice",
    senders: UOB,
    spec: {
      bank: "UOB",
      kind: "notice",
      priority: -10,
      match: { any: ["e-?statement", "e-?advice", "ready for viewing"], none: ["A transaction of"] },
      skip: "UOB statement notice",
    },
  },

  // ── MariBank ────────────────────────────────────────────────────────────
  {
    key: "maribank_card_purchase",
    senders: MARI,
    spec: {
      bank: "MariBank",
      kind: "card_purchase",
      priority: 10,
      match: { all: ["You have made a payment to .+ on your credit card ending"] },
      pattern: `You have made a payment to (?<merchant>.+?) on your credit card ending (?<last4>\\d{4})(?:\\s+with [^.]*FX fees)?\\.`,
      fields: { money: ["Amount"], datetime: ["Transaction Time"] },
      direction: "out",
      accountName: "Mari Credit Card",
    },
  },
  {
    key: "maribank_card_repayment",
    senders: MARI,
    spec: {
      bank: "MariBank",
      kind: "card_repayment",
      priority: 10,
      match: { all: ["received a (?:re)?payment for your Mari Credit Card"] },
      fields: { money: ["Payment Amount", "Amount"], datetime: ["Transaction Time"] },
      direction: "in",
      merchant: "Mari Credit Card",
      description: "Mari Credit Card repayment received",
      accountName: "Mari Credit Card",
      internal: { reason: "credit card bill payment received" },
    },
  },
  {
    key: "maribank_notice",
    senders: MARI,
    spec: {
      bank: "MariBank",
      kind: "notice",
      priority: -10,
      match: {
        any: ["e-?statement", "email address", "has been (?:activated|updated|changed)", "activated", "ready for viewing"],
        none: ["You have made a payment to", "received a (?:re)?payment for"],
      },
      skip: "MariBank notice",
    },
  },

  // ── Citi ────────────────────────────────────────────────────────────────
  {
    key: "citi_card_refund",
    senders: CITI,
    spec: {
      bank: "Citi",
      kind: "card_refund",
      priority: 11,
      match: { all: ["Transaction\\s+amount", "(?:credit|refund|reversal) (?:made|has been)"] },
      pattern: "^(?:.*?on your (?<account>.+?Card)\\b)?",
      fields: {
        money: ["Transaction\\s+amount"],
        date: ["Transaction\\s+date"],
        time: ["Transaction\\s+time"],
        details: ["Transaction\\s+details"],
        last4: ["Account\\s+number"],
      },
      direction: "in",
      merchant: "{details}",
      merchantStrip: "\\s+(?:Singapore\\s+)?SGP?",
      last4From: "last4",
      accountName: "{account}",
      transactionType: "refund",
    },
  },
  {
    key: "citi_card_purchase",
    senders: CITI,
    spec: {
      bank: "Citi",
      kind: "card_purchase",
      priority: 10,
      match: { all: ["Transaction\\s+amount"] },
      pattern: "^(?:.*?charge made on your (?<account>.+?Card)\\b)?",
      fields: {
        money: ["Transaction\\s+amount"],
        date: ["Transaction\\s+date"],
        time: ["Transaction\\s+time"],
        details: ["Transaction\\s+details"],
        last4: ["Account\\s+number"],
      },
      direction: "out",
      merchant: "{details}",
      merchantStrip: "\\s+(?:Singapore\\s+)?SGP?",
      last4From: "last4",
      accountName: "{account}",
    },
  },
  {
    key: "citi_notice",
    senders: CITI,
    spec: {
      bank: "Citi",
      kind: "notice",
      priority: -10,
      match: {
        any: ["change of email", "email address", "new message", "statement", "ready for viewing", "updated"],
        none: ["Transaction\\s+amount"],
      },
      skip: "Citi notice",
    },
  },
];

/** The senders the seeds know, with their bank's name. */
export const SEED_BANKS: Record<string, string> = Object.fromEntries(
  SEED_TEMPLATES.flatMap((seed) => seed.senders.map((sender) => [sender, seed.spec.bank])),
);
