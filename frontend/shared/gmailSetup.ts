/**
 * The Gmail setup guide behind "How to set this up" on Settings › Connections
 * › Gmail, on the web and the phone. Every claim here follows the code:
 * services/data-service/src/modules/chat/mail/gmail.ts (the read-only IMAP
 * client, the connect check and its errors) and modules/email-ingest
 * (poller.ts: every 5 minutes, FIRST_RUN_DAYS back on the first run;
 * filter.ts and ingest.service.ts: which emails are read). Change the words
 * here when that code changes.
 */

export type GmailSetupLink = { label: string; href: string };
export type GmailSetupItem = { title: string; body: string[]; links?: GmailSetupLink[] };

export const GOOGLE_SECURITY_URL = "https://myaccount.google.com/security";
export const GOOGLE_APP_PASSWORDS_URL = "https://myaccount.google.com/apppasswords";
export const GMAIL_IMAP_SETTINGS_URL = "https://mail.google.com/mail/u/0/#settings/fwdandpop";

/** Matches FIRST_RUN_DAYS in email-ingest/poller.ts. */
export const GMAIL_FIRST_RUN_DAYS = 3;

export const GMAIL_SETUP_TITLE = "Set up Gmail";
export const GMAIL_SETUP_INTRO =
  "Fortuna signs in to Gmail with an app password: a 16-letter password Google makes for one app. Your Google password never goes into Fortuna.";

export const GMAIL_SETUP_STEPS: GmailSetupItem[] = [
  {
    title: "Turn on 2-Step Verification",
    body: [
      "Google only offers app passwords when 2-Step Verification is on. In your Google Account, open Security and choose “2-Step Verification”. If it already says On, go to step 2.",
    ],
    links: [{ label: "Google Account › Security", href: GOOGLE_SECURITY_URL }],
  },
  {
    title: "Create an app password",
    body: [
      "Open App passwords, and sign in again if Google asks. Type a name such as “Fortuna”, then press Create.",
      "If the page isn’t found, search “App passwords” in the search bar at the top of your Google Account.",
    ],
    links: [{ label: "App passwords", href: GOOGLE_APP_PASSWORDS_URL }],
  },
  {
    title: "Copy the 16-letter password",
    body: [
      "Google shows the password only once. Copy it before you close the window; if you lose it, make a new one. The spaces between the groups of four don’t matter.",
    ],
  },
  {
    title: "Enter it in Fortuna",
    body: [
      "Enter the Gmail address your bank alerts go to and the app password, then press Save and test. Fortuna signs in once to check them, and saves them only if Gmail accepts.",
      `From then on Fortuna reads new mail every 5 minutes. The first check also looks back over the last ${GMAIL_FIRST_RUN_DAYS} days, so recent alerts show up in To review. Check now reads straight away.`,
    ],
  },
  {
    title: "If it still won’t connect, check IMAP",
    body: [
      "Gmail now has IMAP on for all accounts, so there’s usually nothing to do. If Gmail’s Settings › See all settings › Forwarding and POP/IMAP still shows an IMAP access option, make sure IMAP is enabled.",
    ],
    links: [{ label: "Gmail › Forwarding and POP/IMAP", href: GMAIL_IMAP_SETTINGS_URL }],
  },
];

export const GMAIL_TROUBLESHOOTING: GmailSetupItem[] = [
  {
    title: "“App passwords” isn’t there",
    body: [
      "2-Step Verification is off (step 1); or it’s a work or school account whose admin turned app passwords off; or the account uses Google’s Advanced Protection, which doesn’t allow them.",
    ],
  },
  {
    title: "“Gmail rejected the address or app password”",
    body: [
      "Check the address is the Google account you made the app password in. Then make a new app password and enter that: Google won’t show the old one again.",
    ],
  },
  {
    title: "“Enter your Gmail address and the 16-letter app password”",
    body: ["The address isn’t a full email address, or the password is too short. Paste the whole 16 letters."],
  },
  {
    title: "“Could not reach Gmail”",
    body: ["Fortuna couldn’t reach Gmail’s server. The password isn’t the problem; try again in a few minutes."],
  },
  {
    title: "You changed your Google password",
    body: [
      "Changing your Google Account password deletes all its app passwords, so the Gmail card here shows “Needs a new password”. Make a new app password and enter it with Change app password.",
    ],
  },
  {
    title: "“Is this the mailbox the alerts go to?”",
    body: [
      "Shown under Show details when none of your banks’ alerts are in this mailbox. Connect the Gmail address your bank sends alerts to.",
    ],
  },
];

export const GMAIL_PRIVACY: GmailSetupItem[] = [
  {
    title: "Fortuna only reads",
    body: [
      "An app password can open your whole mailbox, but Fortuna opens it read-only. It never marks, changes, moves, deletes or sends mail. The app password is stored encrypted and never shown again.",
    ],
  },
  {
    title: "Which emails it reads",
    body: [
      "Fortuna looks at each new email’s sender and subject. Mail from your banks’ alert senders is always read. Other mail is skipped when it’s in Gmail’s Promotions, Social or Forums tabs or looks like marketing; the rest is kept only if it reads like a transaction, with an amount and words such as “debited” or “card ending”. Skipped emails aren’t saved.",
      "An alert in a layout Fortuna hasn’t learned yet is sent once, as text, to the AI provider set up under Rules & AI. Learned layouts are read in Fortuna, without the AI.",
      "The assistant in Chat can also search the mailbox, only for DBS PayLah! alert emails.",
    ],
  },
  {
    title: "Taking access away",
    body: [
      "Delete the app password on Google’s App passwords page, and Fortuna can’t sign in any more. Or press Disconnect Gmail under Show details: Fortuna stops reading and deletes the saved password.",
    ],
    links: [{ label: "App passwords", href: GOOGLE_APP_PASSWORDS_URL }],
  },
];
