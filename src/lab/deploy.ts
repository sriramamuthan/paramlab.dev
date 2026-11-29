// Copied from postmortem-lab/packages/toolkit/src/deploy.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * A fleet of servers and the software versions on them, for simulating partial deployments.
 *
 * A deployment that reaches most servers but not all leaves a fleet where the same input can mean different things on
 * different machines. `deploy` copies a version to each server in turn (optionally missing one, as a person might), and
 * `verifyFleet` is the check that would have caught it: every server must report the expected version.
 */

export interface Server<V> {
  id: number;
  version: V;
}

export interface DeployOptions {
  /** Server ids the copy never reaches (a missed step). */
  missed?: number[];
}

export function fleet<V>(size: number, version: V): Server<V>[] {
  return Array.from({ length: size }, (_, id) => ({ id, version }));
}

/** Copy `version` to every server except the missed ones. Returns a new fleet. */
export function deploy<V>(servers: Server<V>[], version: V, options: DeployOptions = {}): Server<V>[] {
  const missed = new Set(options.missed ?? []);
  return servers.map((s) => (missed.has(s.id) ? s : { ...s, version }));
}

/** Thrown when a fleet doesn't match the version it should be running. */
export class DeployMismatch extends Error {
  readonly stale: number[];

  constructor(expected: string, stale: number[]) {
    super(`Deploy check failed: server${stale.length > 1 ? 's' : ''} ${stale.map((s) => s + 1).join(', ')} not running ${expected}`);
    this.name = 'DeployMismatch';
    this.stale = stale;
  }
}

/** The second pair of eyes: confirm every server runs `expected`, or throw naming the ones that don't. */
export function verifyFleet<V>(servers: Server<V>[], expected: V): void {
  const stale = servers.filter((s) => s.version !== expected).map((s) => s.id);
  if (stale.length) throw new DeployMismatch(String(expected), stale);
}
