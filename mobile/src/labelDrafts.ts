/**
 * Labels typed on a card and not saved yet, kept per entry beside the edits
 * still being saved. A tap on a button doesn't blur the label's box on the
 * phone (the screens keep taps while the keyboard is open), and Android's back
 * button hides the keyboard and leaves it focused, so whatever acts on an entry
 * saves its label first with `flush` instead of relying on blur.
 */

export interface LabelFailure {
  id: string;
  text: string;
  error: unknown;
}

export interface LabelDraftOptions {
  /**
   * Saves one label (trimmed; empty clears it). It throws when it wasn't saved,
   * or resolves false when it wasn't and the user has been told already.
   */
  save: (id: string, text: string) => Promise<unknown>;
  /** A label was saved: show it on the entry before anything reloads. */
  onSaved?: (id: string, text: string) => void;
  /** After a label saved on its own; not after `flush`, whose caller reloads when it is done. */
  refresh?: () => unknown;
  /** Labels that weren't saved; their text stays typed, for another try. */
  onError?: (failures: LabelFailure[]) => void;
}

interface Draft {
  text: string;
  /** The label as saved, to tell a change from a box that was only looked at. */
  saved: string;
}

export class LabelDrafts {
  private options: () => LabelDraftOptions;
  private drafts = new Map<string, Draft>();
  /** The label being saved per entry, so Done and the blur after it save once. */
  private saving = new Map<string, { text: string; run: Promise<boolean> }>();
  /** Every edit of an entry still being saved; false once one of them failed. Gone when they settle. */
  private pending = new Map<string, Promise<boolean>>();

  /** Read at each use, so a screen can pass its latest callbacks. */
  constructor(options: () => LabelDraftOptions) {
    this.options = options;
  }

  /** What is typed for an entry and not saved, or undefined. */
  get(id: string) {
    return this.drafts.get(id)?.text;
  }

  /** The label an entry has or is about to have: what is typed, or else the saved one. */
  label(id: string, saved: string | null | undefined) {
    const text = this.get(id);
    return text === undefined ? (saved ?? null) : text.trim() || null;
  }

  /** Typing in an entry's label box; `saved` is the label it has now. */
  set(id: string, text: string, saved: string | null | undefined) {
    if (text.trim() === (saved ?? "") && !this.saving.has(id)) this.drafts.delete(id);
    else this.drafts.set(id, { text, saved: saved ?? "" });
  }

  /** Forgets what is typed: the entries it was for are going away unsaved. */
  discard() {
    this.drafts.clear();
  }

  /** One save at a time per entry, in the order they were made; resolves whether this one worked. */
  queue(id: string, task: () => Promise<boolean>): Promise<boolean> {
    const previous = this.pending.get(id) ?? Promise.resolve(true);
    const run = previous.then(task).catch(() => false);
    const all: Promise<boolean> = Promise.all([previous, run]).then(([before, ok]) => {
      // A failure isn't kept once it is settled, so the next try starts clean.
      if (this.pending.get(id) === all) this.pending.delete(id);
      return before && ok;
    });
    this.pending.set(id, all);
    return run;
  }

  /** Saves an entry's typed label, if it changed; the same promise while that label is already being saved. */
  commit(id: string): Promise<boolean> {
    return this.start(id, true, (failure) => this.options().onError?.([failure]));
  }

  /** Saves every typed label, without waiting. */
  commitAll() {
    for (const id of [...this.drafts.keys()]) void this.commit(id);
  }

  /**
   * Saves the typed labels of these entries (all of them by default) and waits
   * for their other edits. False when something wasn't saved: the error has
   * been shown and the text is still typed, so the caller stops there.
   */
  async flush(ids?: string[]): Promise<boolean> {
    const failures: LabelFailure[] = [];
    const settle = async (id: string) => {
      // Again for what was typed or changed meanwhile.
      while (this.drafts.has(id) || this.pending.has(id)) {
        const saved = this.start(id, false, (failure) => failures.push(failure));
        const others = this.pending.get(id) ?? true;
        if (!(await saved) || !(await others)) return false;
      }
      return true;
    };
    const targets = new Set(ids ?? [...this.drafts.keys(), ...this.pending.keys()]);
    const saved = await Promise.all([...targets].map(settle));
    if (failures.length) this.options().onError?.(failures);
    return saved.every(Boolean);
  }

  private start(id: string, refresh: boolean, fail: (failure: LabelFailure) => void): Promise<boolean> {
    const draft = this.drafts.get(id);
    if (!draft) return Promise.resolve(true);
    const text = draft.text.trim();
    const saving = this.saving.get(id);
    if (saving?.text === text) return saving.run;
    if (!saving && text === draft.saved) {
      this.drafts.delete(id);
      return Promise.resolve(true);
    }
    const run = this.queue(id, async () => {
      let error: { cause: unknown } | null = null;
      let ok = false;
      try {
        ok = (await this.options().save(id, text)) !== false;
      } catch (cause) {
        error = { cause };
      }
      if (this.saving.get(id)?.run === run) this.saving.delete(id);
      if (!ok) {
        if (error) fail({ id, text, error: error.cause });
        return false;
      }
      const now = this.drafts.get(id);
      if (now?.text.trim() === text) this.drafts.delete(id);
      // More was typed while it saved: that is compared with what is saved now.
      else if (now) now.saved = text;
      this.options().onSaved?.(id, text);
      if (refresh) void this.options().refresh?.();
      return true;
    });
    this.saving.set(id, { text, run });
    return run;
  }
}

/** What to tell the user about labels that weren't saved, naming the text so it isn't lost with the screen. */
export function labelFailureMessage(failures: LabelFailure[]) {
  const [first] = failures;
  const reason = (first?.error as Error | undefined)?.message || String(first?.error ?? "");
  const what =
    failures.length > 1 ? `${failures.length} labels weren't saved` : first?.text ? `The label “${first.text}” wasn't saved` : "The label wasn't cleared";
  return reason ? `${what}: ${reason}` : `${what}.`;
}

/**
 * Marks entries reviewed once their typed labels are saved. Resolves false,
 * without marking any of them, when a label (or another edit) wasn't saved.
 */
export async function reviewAfterLabels(drafts: LabelDrafts, ids: string[], markReviewed: (ids: string[]) => Promise<unknown>) {
  if (!(await drafts.flush(ids))) return false;
  await markReviewed(ids);
  return true;
}
