/**
 * History engine (command pattern).
 * Every document mutation goes through a Command so it can be undone, shown in
 * the History panel and (Phase 13) recorded as an Action.
 */
export interface Command {
  label: string;
  /** Apply the change. Called on first push and on redo. */
  do(): void;
  undo(): void;
  /** Approximate bytes retained by this command (for the memory budget). */
  bytes?: number;
}

export interface HistoryEntry { label: string; index: number }

export class History {
  private stack: Command[] = [];
  /** number of applied commands; stack[0..cursor) are applied */
  private cursor = 0;
  private listeners = new Set<() => void>();
  maxStates: number;
  maxBytes: number;

  constructor(maxStates = 50, maxBytes = 1024 * 1024 * 1024) {
    this.maxStates = maxStates;
    this.maxBytes = maxBytes;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  push(cmd: Command): void {
    cmd.do();
    // Drop the redo branch.
    this.stack.length = this.cursor;
    this.stack.push(cmd);
    this.cursor = this.stack.length;
    this.trim();
    this.notify();
  }

  private trim(): void {
    let bytes = this.stack.reduce((s, c) => s + (c.bytes ?? 0), 0);
    while (this.stack.length > 0 && (this.stack.length > this.maxStates || bytes > this.maxBytes)) {
      const dropped = this.stack.shift()!;
      bytes -= dropped.bytes ?? 0;
      this.cursor = Math.max(0, this.cursor - 1);
    }
  }

  get canUndo(): boolean { return this.cursor > 0; }
  get canRedo(): boolean { return this.cursor < this.stack.length; }
  get position(): number { return this.cursor; }

  undo(): boolean {
    if (!this.canUndo) return false;
    this.cursor -= 1;
    this.stack[this.cursor]!.undo();
    this.notify();
    return true;
  }

  redo(): boolean {
    if (!this.canRedo) return false;
    this.stack[this.cursor]!.do();
    this.cursor += 1;
    this.notify();
    return true;
  }

  /** Move to the state *after* `count` commands are applied (0 = original state). */
  jumpTo(count: number): void {
    const target = Math.max(0, Math.min(this.stack.length, count));
    let changed = false;
    while (this.cursor > target) { this.cursor -= 1; this.stack[this.cursor]!.undo(); changed = true; }
    while (this.cursor < target) { this.stack[this.cursor]!.do(); this.cursor += 1; changed = true; }
    if (changed) this.notify();
  }

  entries(): HistoryEntry[] {
    return this.stack.map((c, i) => ({ label: c.label, index: i + 1 }));
  }

  clear(): void {
    this.stack = [];
    this.cursor = 0;
    this.notify();
  }
}
