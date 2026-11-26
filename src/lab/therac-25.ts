// Copied from postmortem-lab/incidents/04-therac-25/src/treat.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * The Therac-25 race at Tyler, Texas (March and April 1986), on a deterministic scheduler.
 *
 * From Leveson & Turner (IEEE Computer, 1993): the operator typed "x" (X-ray) for the mode, moved down to the command
 * line, noticed the mistake, used cursor-up to change it to "e" (electron), and returned, all within about 8 seconds.
 * Two tasks shared the mode. The treatment task (Treat, subroutine Datent) read it once to set the beam's power, then
 * spent about 8 seconds setting the bending magnets (subroutines Magnet and Ptime). Ptime only looked for edits while a
 * "bending magnets" flag was set, and cleared that flag on its first pass, so edits during the rest of the 8 seconds
 * were never seen. Meanwhile another task (Hand) moved the turntable to match the new mode on the screen. The beam was
 * set for X-ray power (about 100 times the current used for electrons) with the turntable in the electron position: no
 * target or flattener in the way. The software had no check that the two agreed.
 *
 * Simplified: timings of the operator's keystrokes are illustrative (the paper gives "within 8 seconds"); setup after
 * the magnets is one step; an edit that starts after setup has finished sends the treatment back to data entry (the
 * paper reports that only fast edits caused the overdose). Doses aren't modelled, only which beam reaches the patient.
 */
import { Scheduler } from './toolkit.ts';

export type Mode = 'x' | 'e';

/** The scheduler started tasks every 0.1 s (sidebar: software development and design). */
export const TICK = 0.1;
/** Setting the bending magnets takes about 8 seconds. */
export const MAGNET_SECONDS = 8;

export interface TreatOptions {
  /** Seconds after first reaching the command line that the operator presses cursor-up to fix the mode. Omit for no edit. */
  editAt?: number;
  /** Seconds the edit takes: cursor up, type "e", then carriage returns back down to the command line. */
  editTakes?: number;
  /** AECL's fix: keep watching for edits until all the magnets are set, not just on the first pass. */
  watchWholeMagnetTime?: boolean;
  /** A hardware interlock, like the Therac-20's: refuse to fire if the turntable doesn't match the beam's power. */
  hardwareInterlock?: boolean;
}

export type Outcome = 'electron' | 'x-ray' | 'overdose' | 'blocked';

export interface Frame {
  t: number;
  /** What the screen shows, what the beam's power is set for, and where the turntable is. */
  screen: Mode;
  beamSetFor: Mode | null;
  turntable: Mode;
  phase: 'data entry' | 'setting magnets' | 'beam ready' | 'beam on';
  editing: boolean;
}

export interface Treatment {
  outcome: Outcome;
  beamOnAt: number;
  frames: Frame[];
  log: { t: number; who: string; text: string }[];
}

export function treat(options: TreatOptions = {}): Treatment {
  const s = new Scheduler(TICK);

  // Shared variables, as in the real software: no locks, just memory both tasks read and write.
  let meos: Mode = 'x'; // the mode/energy the keyboard handler decoded from the screen
  let dataEntryComplete = true; // the operator has reached the command line (t = 0)
  let onCommandLine = true;
  let editRequest = false; // set by the keyboard handler on every keystroke while editing
  let bendingMagnetFlag = false;

  let phase: Frame['phase'] = 'data entry';
  let beamSetFor: Mode | null = null;
  let turntable: Mode = 'x';
  let magnetsDoneTick = 0;
  // With an edit planned, the operator noticed the mistake before pressing beam on, so waits until it's fixed.
  let operatorReadyTick: number | null = options.editAt === undefined ? 0 : null;
  let beamOnAt = -1;
  let outcome: Outcome | undefined;

  // The operator: an edit is three keystrokes spread over editTakes seconds.
  if (options.editAt !== undefined) {
    const at = options.editAt;
    const takes = options.editTakes ?? 3;
    const keystroke = (who: string, text: string, apply: () => void) => () => {
      apply();
      editRequest = true;
      s.note(who, text);
    };
    s.at(at, 'operator', keystroke('operator', 'Cursor up to fix the mode', () => {
      onCommandLine = false;
      operatorReadyTick = null;
      if (phase === 'beam ready') {
        // Editing after setup has finished: the treatment goes back to data entry and will be set up again.
        phase = 'data entry';
        dataEntryComplete = false;
        s.note('keyboard', 'Setup cancelled: back to data entry');
      }
    }));
    s.at(at + takes / 2, 'operator', keystroke('operator', 'Types "e": the screen now says electron', () => (meos = 'e')));
    s.at(at + takes, 'operator', keystroke('operator', 'Carriage returns back to the command line', () => {
      onCommandLine = true;
      dataEntryComplete = true;
      operatorReadyTick = s.tick;
    }));
  }

  // Treat: data entry (Datent), then the bending magnets (Magnet + Ptime), then beam ready.
  s.add({
    name: 'treat',
    run: (tick) => {
      if (phase === 'data entry' && dataEntryComplete) {
        beamSetFor = meos; // high byte of MEOS: index into the table of beam parameters
        bendingMagnetFlag = true;
        editRequest = false;
        magnetsDoneTick = tick + s.toTick(MAGNET_SECONDS);
        phase = 'setting magnets';
        s.note('treat', `Reads the mode: ${meos === 'x' ? 'X-ray' : 'electron'}. Sets the beam's power, starts the magnets (8 s)`);
        return;
      }
      if (phase === 'setting magnets') {
        // Ptime: looks for edits only while the bending-magnet flag is set.
        if (bendingMagnetFlag && editRequest) {
          bendingMagnetFlag = false;
          phase = 'data entry';
          s.note('treat', 'Notices the edit. Stops and goes back to read the mode again');
          return;
        }
        if (!options.watchWholeMagnetTime) bendingMagnetFlag = false; // the bug: cleared at the end of the first pass
        if (tick >= magnetsDoneTick) {
          bendingMagnetFlag = false;
          phase = 'beam ready';
          s.note('treat', 'Magnets set. "Beam ready"');
        }
      }
    },
  });

  // Hand: keeps the turntable matched to the mode on the screen (low byte of MEOS), independently of Treat.
  s.add({
    name: 'hand',
    run: () => {
      if (turntable !== meos) {
        turntable = meos;
        s.note('hand', `Turntable moves to the ${meos === 'x' ? 'X-ray position (target in the beam)' : 'electron position (no target)'}`);
      }
    },
  });

  const frames: Frame[] = [];
  s.runUntil(
    30,
    () => outcome !== undefined,
    (tick) => {
      // The operator presses B (beam on) half a second after seeing "beam ready" with the cursor on the command line.
      if (phase === 'beam ready' && onCommandLine && operatorReadyTick !== null && beamOnAt < 0) {
        const ready = Math.max(operatorReadyTick, magnetsDoneTick);
        if (tick >= ready + s.toTick(0.5)) {
          beamOnAt = s.seconds;
          phase = 'beam on';
          s.note('operator', 'Presses B: beam on');
          if (options.hardwareInterlock && beamSetFor !== turntable) {
            outcome = 'blocked';
            s.note('interlock', 'Turntable doesn’t match the beam’s power. Beam blocked before any dose');
          } else if (beamSetFor === 'x' && turntable === 'e') {
            outcome = 'overdose';
            s.note('beam', 'X-ray power with no target in the way: a massive overdose');
          } else {
            outcome = beamSetFor === 'x' ? 'x-ray' : 'electron';
            s.note('beam', `Correct ${outcome === 'x-ray' ? 'X-ray' : 'electron'} treatment`);
          }
        }
      }
      frames.push({ t: s.seconds, screen: meos, beamSetFor, turntable, phase, editing: !onCommandLine });
    },
  );

  return { outcome: outcome ?? 'blocked', beamOnAt, frames, log: s.log };
}
