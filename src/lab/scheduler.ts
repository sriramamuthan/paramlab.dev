// Copied from postmortem-lab/packages/toolkit/src/scheduler.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * A deterministic scheduler for reproducing races.
 *
 * Real races depend on timing that changes from run to run, which is why they are hard to reproduce. Here time moves
 * in fixed ticks, outside events (a keypress, a sensor) happen at exact moments, and tasks run in a fixed order on
 * every tick. The same inputs always give the same interleaving, so a race becomes an ordinary failing test.
 */

export interface Task {
  name: string;
  /** Called once per tick, after that tick's events. */
  run(tick: number): void;
}

export interface LogEntry {
  /** Time in seconds. */
  t: number;
  who: string;
  text: string;
}

interface Pending {
  tick: number;
  order: number;
  who: string;
  fire: () => void;
}

export class Scheduler {
  /** Seconds per tick. */
  readonly tickSeconds: number;
  readonly log: LogEntry[] = [];
  private readonly tasks: Task[] = [];
  private readonly pending: Pending[] = [];
  private current = 0;
  private added = 0;

  constructor(tickSeconds: number) {
    this.tickSeconds = tickSeconds;
  }

  get tick(): number {
    return this.current;
  }

  get seconds(): number {
    return this.toSeconds(this.current);
  }

  toSeconds(tick: number): number {
    return Math.round(tick * this.tickSeconds * 1000) / 1000;
  }

  toTick(seconds: number): number {
    return Math.round(seconds / this.tickSeconds);
  }

  /** Add a task that runs every tick. Tasks run in the order they were added. */
  add(task: Task): void {
    this.tasks.push(task);
  }

  /** Schedule a one-off event at `seconds`. Events at the same tick fire in the order they were scheduled. */
  at(seconds: number, who: string, fire: () => void): void {
    this.pending.push({ tick: this.toTick(seconds), order: this.added++, who, fire });
  }

  note(who: string, text: string): void {
    this.log.push({ t: this.seconds, who, text });
  }

  /** Run ticks until `seconds` have passed or `stop()` returns true. Calls `each` after every tick. */
  runUntil(seconds: number, stop: () => boolean = () => false, each?: (tick: number) => void): void {
    const last = this.toTick(seconds);
    for (; this.current <= last; this.current++) {
      const due = this.pending.filter((p) => p.tick === this.current).sort((a, b) => a.order - b.order);
      for (const p of due) p.fire();
      for (const task of this.tasks) task.run(this.current);
      each?.(this.current);
      if (stop()) return;
    }
  }
}
