/**
 * Edits of table entries still being saved, one at a time per entry and in the
 * order they were made, so an action on an entry (Mark reviewed) can wait for
 * them. A failed save is kept only for the click it happened in: that click
 * must not go on, and the next one starts clean.
 */
export class PendingEdits {
  private pending = new Map<string, Promise<boolean>>();
  private failed = new Set<string>();

  /** Saves after the entry's earlier edits. `save` resolves whether it worked, having told the user when not. */
  queue(id: string, save: () => Promise<boolean>): Promise<boolean> {
    const run = (this.pending.get(id) ?? Promise.resolve(true)).then(save).catch(() => false);
    const settled = run.then((ok) => {
      if (!ok) this.failed.add(id);
      if (this.pending.get(id) === settled) this.pending.delete(id);
      return ok;
    });
    this.pending.set(id, settled);
    return settled;
  }

  /**
   * A new press of the mouse or a key. Leaving a cell by pressing a button
   * saves the cell first, and a quick failure can be over before the click
   * arrives; it still belongs to that press.
   */
  newPress() {
    this.failed.clear();
  }

  /** Waits for these entries' edits; false when one of them wasn't saved. */
  async settle(ids: string[]): Promise<boolean> {
    const waitFor = async (id: string) => {
      // Again for an edit made meanwhile.
      while (this.pending.has(id)) await this.pending.get(id);
      return !this.failed.has(id);
    };
    const saved = await Promise.all(ids.map(waitFor));
    return saved.every(Boolean);
  }
}
