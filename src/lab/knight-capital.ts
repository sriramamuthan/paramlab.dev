// Copied from postmortem-lab/incidents/05-knight-capital/src/router.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * Knight Capital's order router (SMARS) on 1 August 2012, as a deterministic simulation.
 *
 * From the SEC's order (Release 34-70694, 16 October 2013): new code for the NYSE Retail Liquidity Program (RLP) replaced
 * Power Peg, a function unused since 2003, and reused the flag that used to switch Power Peg on. A technician didn't copy
 * the new code to one of the eight SMARS servers, and no second person reviewed the deployment. On that server, orders
 * carrying the flag woke up Power Peg. Because its "cumulative quantity" check had been moved in 2005, it kept sending
 * child orders without regard to how many shares had already been bought or sold. Trying to fix it, Knight uninstalled
 * the new code from the seven good servers, which made all eight behave the same way. In about 45 minutes: over
 * 4 million executions, more than 397 million shares, and a loss of more than $460 million.
 *
 * Simplified (illustrative, calibrated to the SEC's totals): each server receives one flagged order a minute; the
 * rollback happens 21 minutes after the open (the order doesn't give a time), which puts about 212 orders through
 * Power Peg; a runaway order sends child orders at a fixed rate; and the loss grows in proportion to the shares
 * traded. The rate and the loss per share are calibrated so the as-it-happened run ends at the SEC's totals.
 */
import { deploy, fleet, verifyFleet, DeployMismatch, type Server } from './toolkit.ts';

export type Code = 'power peg' | 'rlp' | 'old, power peg deleted';

export const SERVERS = 8;
/** The server the technician missed (the eighth). */
export const MISSED_SERVER = 7;
/** 9:30 to about 10:15: roughly 45 minutes (SEC ¶1, ¶17). */
export const MINUTES = 45;
/** When staff uninstalled the new code from the seven good servers. The SEC gives no time; illustrative. */
export const ROLLBACK_MINUTE = 21;
/** Shares in each parent order and in each child order (illustrative). */
export const PARENT_SHARES = 1000;
export const CHILD_SHARES = 100;

/** The SEC's totals (¶1, ¶17). */
export const SEC = { executions: 4_000_000, shares: 397_000_000, loss: 460_000_000, parents: 212, long: 3.5e9, short: 3.15e9 };

export interface MorningOptions {
  /** Minute after the open when staff roll the seven good servers back to the old code. null: they don't. */
  rollbackMinute?: number | null;
  /** Fix: a second person checks every server runs the new code before the open. */
  verifyDeploy?: boolean;
  /** Fix: delete Power Peg instead of leaving it callable behind a reused flag. */
  deleteDeadCode?: boolean;
  /** Fix: a server halts itself when it sends more shares for an order than the order asked for. */
  brake?: boolean;
}

export interface Frame {
  /** Seconds after 9:30. */
  t: number;
  executions: number;
  shares: number;
  loss: number;
  runaway: number;
  servers: { code: Code; halted: boolean; runaway: number }[];
}

export interface Morning {
  outcome: 'normal' | 'runaway';
  /** Set when the deployment check found the missed server before the open. */
  deployCheck?: string;
  executions: number;
  shares: number;
  loss: number;
  /** Parent orders that went through Power Peg. */
  powerPegOrders: number;
  frames: Frame[];
  log: { t: number; text: string }[];
}

interface Parent {
  server: number;
  sent: number;
  runaway: boolean;
}

function simulate(options: MorningOptions, childPerSecond: number, lossPerShare: number): Morning {
  const log: { t: number; text: string }[] = [];
  const rollback = options.rollbackMinute === undefined ? ROLLBACK_MINUTE : options.rollbackMinute;
  const oldCode: Code = options.deleteDeadCode ? 'old, power peg deleted' : 'power peg';

  // The deployment, from 27 July: the new code goes onto every server but the eighth.
  let servers: Server<Code>[] = deploy(fleet(SERVERS, oldCode), 'rlp', { missed: [MISSED_SERVER] });
  let deployCheck: string | undefined;
  if (options.verifyDeploy) {
    try {
      verifyFleet(servers, 'rlp');
    } catch (e) {
      if (!(e instanceof DeployMismatch)) throw e;
      deployCheck = e.message;
      servers = deploy(servers, 'rlp');
      log.push({ t: -60 * 60, text: `${e.message}. Copied the new code to it before the open.` });
    }
  }
  if (!options.deleteDeadCode && servers[MISSED_SERVER]!.version === 'power peg') {
    log.push({ t: -89 * 60, text: '8:01 onwards: 97 automated emails say "Power Peg disabled". Nobody treats them as alerts.' });
  }

  const halted = new Set<number>();
  const parents: Parent[] = [];
  let executions = 0;
  let shares = 0;
  let powerPegOrders = 0;
  let carry = 0;
  const frames: Frame[] = [];

  for (let t = 0; t <= MINUTES * 60; t++) {
    // Staff only roll back if they can see something running away.
    const visible = parents.some((p) => p.runaway && !halted.has(p.server));
    if (rollback !== null && t === rollback * 60 && servers.some((s) => s.version === 'rlp') && visible) {
      servers = servers.map((s) => ({ ...s, version: oldCode }));
      log.push({ t, text: 'Staff uninstall the new code from the seven good servers. Now all eight run the old code.' });
    }

    // Each server receives one flagged order a minute, staggered by seven seconds.
    const server = (t % 60) / 7;
    if (Number.isInteger(server) && server < SERVERS && !halted.has(server)) {
      const code = servers[server]!.version;
      if (code === 'power peg') {
        powerPegOrders++;
        parents.push({ server, sent: 0, runaway: true });
        if (powerPegOrders === 1) log.push({ t, text: `Server ${server + 1} gets an order with the reused flag. Power Peg wakes up and starts sending orders.` });
      } else {
        // The new code (or the old code without Power Peg) fills the order and stops.
        executions += PARENT_SHARES / CHILD_SHARES;
        shares += PARENT_SHARES;
      }
    }

    // Power Peg: its stop counter was moved in 2005, so it never sees that the order is filled.
    carry += childPerSecond;
    const perParent = Math.floor(carry);
    carry -= perParent;
    for (const p of parents) {
      if (!p.runaway || halted.has(p.server)) continue;
      for (let i = 0; i < perParent; i++) {
        if (options.brake && p.sent + CHILD_SHARES > PARENT_SHARES) {
          halted.add(p.server);
          log.push({ t, text: `Brake: server ${p.server + 1} tried to send more than its order asked for. It stops itself.` });
          break;
        }
        p.sent += CHILD_SHARES;
        executions++;
        shares += CHILD_SHARES;
      }
    }

    if (t % 10 === 0) {
      const runaway = parents.filter((p) => p.runaway && !halted.has(p.server)).length;
      frames.push({
        t,
        executions,
        shares,
        loss: excessShares(parents) * lossPerShare,
        runaway,
        servers: servers.map((s) => ({
          code: s.version,
          halted: halted.has(s.id),
          runaway: parents.filter((p) => p.server === s.id && p.runaway && !halted.has(s.id)).length,
        })),
      });
    }
  }

  const loss = excessShares(parents) * lossPerShare;
  if (powerPegOrders > 0 && !options.brake) log.push({ t: MINUTES * 60, text: 'About 10:15: the runaway orders are finally stopped.' });
  const result: Morning = { outcome: excessShares(parents) > 0 ? 'runaway' : 'normal', executions, shares, loss, powerPegOrders, frames, log };
  if (deployCheck !== undefined) result.deployCheck = deployCheck;
  return result;
}

/** Shares sent beyond what the orders asked for: the unwanted trades. */
function excessShares(parents: Parent[]): number {
  return parents.reduce((n, p) => n + Math.max(0, p.sent - PARENT_SHARES), 0);
}

// Calibrated: with one child order per second per runaway order, measure the as-it-happened run, then scale the rate so
// it ends at the SEC's 4 million executions, and set the loss per unwanted share so it ends at $460 million.
const unit = simulate({}, 1, 1);
const normalExecutions = unit.executions - unit.loss / CHILD_SHARES - unit.powerPegOrders * (PARENT_SHARES / CHILD_SHARES);
const CHILD_ORDERS_PER_SECOND = (SEC.executions - normalExecutions) / (unit.executions - normalExecutions);
const calibrated = simulate({}, CHILD_ORDERS_PER_SECOND, 1);
const LOSS_PER_UNWANTED_SHARE = SEC.loss / calibrated.loss;

export function morning(options: MorningOptions = {}): Morning {
  return simulate(options, CHILD_ORDERS_PER_SECOND, LOSS_PER_UNWANTED_SHARE);
}
