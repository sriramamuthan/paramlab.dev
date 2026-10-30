// Copied from postmortem-lab/incidents/03-patriot/src/clock.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * The Patriot battery at Dhahran (25 February 1991) as a deterministic model of its clock and radar search window.
 *
 * From the GAO report (IMTEC-92-26): the weapons control computer counted time in tenths of a second as a whole
 * number. To predict where a Scud would appear next, it turned that count into seconds, a real number, in 24-bit
 * registers, so the result could be no more precise than 24 bits. The loss grows with how long the system has been
 * running. The radar then looks for the Scud in a "range gate", a window placed using that time, and the window slides
 * away from the target. Alpha Battery had been running for over 100 hours: by then the clock was 0.3433 s off, the
 * window had moved 687 m, and the Scud was outside it.
 *
 * Calibrated to the report: chopping one tenth to 23 binary digits after the point reproduces the GAO's table of
 * inaccuracy (Appendix II) to four decimals; metres of window shift per second of clock error is the ratio in that table
 * (687 m for 0.3433 s); the window size comes from the Israeli data (a 20% shift after 8 hours, 55 m in the table); and
 * the Patriot will not track a Scud once the shift reaches 50% (p. 8). How the computer did the arithmetic, instruction
 * by instruction, is simplified to a single multiplication.
 */
import { chop } from './toolkit.ts';

/** The clock counts tenths of a second. */
export const TICKS_PER_SECOND = 10;
/** One tenth, as the 24-bit register held it. */
export const STORED_TENTH = chop(0.1, 23);
/** Window shift per second of clock error: the ratio in GAO Appendix II (687 m at 0.3433 s). */
export const METRES_PER_SECOND_OF_ERROR = 687 / 0.3433;
/** Half the window's length: a 55 m shift was 20% after 8 hours (p. 7 and Appendix II). */
export const WINDOW_HALF_LENGTH = 55 / 0.2;
/** The Patriot will not track a Scud when the window has shifted 50% or more (p. 8). */
export const LOST_AT_SHIFT = 0.5;
/** Alpha Battery at Dhahran had been running continuously for over 100 hours (p. 9). */
export const DHAHRAN_HOURS = 100;

export interface ClockOptions {
  /** The workaround: restart every N hours. A restart sets the clock back to zero (p. 9). */
  rebootEveryHours?: number;
  /** The fix: convert time without the 24-bit loss (the modified software compensated for it, p. 9). */
  exactTime?: boolean;
}

export interface Reading {
  /** Hours since the battery was switched on, and since its last restart. */
  hours: number;
  uptimeHours: number;
  /** The real time since the last restart, and what the computer worked out, in seconds. */
  trueSeconds: number;
  computedSeconds: number;
  /** How far the computed time lags (s), how far the search window has slid (m), and as a share of the window. */
  clockError: number;
  windowShift: number;
  shiftFraction: number;
  /** False once the Scud is outside the window: the Patriot doesn't track or engage it. */
  tracks: boolean;
}

export function readClock(hours: number, options: ClockOptions = {}): Reading {
  const every = options.rebootEveryHours;
  const uptimeHours = every ? hours % every : hours;
  const ticks = Math.round(uptimeHours * 3600 * TICKS_PER_SECOND);
  const trueSeconds = ticks / TICKS_PER_SECOND;
  const computedSeconds = options.exactTime ? ticks / TICKS_PER_SECOND : ticks * STORED_TENTH;
  const clockError = trueSeconds - computedSeconds;
  const windowShift = clockError * METRES_PER_SECOND_OF_ERROR;
  const shiftFraction = windowShift / WINDOW_HALF_LENGTH;
  return { hours, uptimeHours, trueSeconds, computedSeconds, clockError, windowShift, shiftFraction, tracks: shiftFraction < LOST_AT_SHIFT };
}

/** Readings every `step` hours from switch-on to `hours`. */
export function run(hours: number, options: ClockOptions = {}, step = 1): Reading[] {
  const out: Reading[] = [];
  for (let h = 0; h <= hours + 1e-9; h += step) out.push(readClock(h, options));
  return out;
}

/** The first moment (to the minute) the Patriot can no longer track a Scud, or undefined if it never happens. */
export function firstMiss(hours: number, options: ClockOptions = {}): number | undefined {
  for (let m = 0; m <= hours * 60; m++) {
    if (!readClock(m / 60, options).tracks) return m / 60;
  }
  return undefined;
}
