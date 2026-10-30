// Copied from postmortem-lab/packages/toolkit/src/fixedpoint.ts by scripts/sync-lab.mjs. Edit it there.
/**
 * Fixed-point numbers: a fixed number of binary digits after the point, like a register in an older computer.
 *
 * Most decimal fractions have no exact binary form. One tenth is 0.000110011001100… in binary, repeating forever, so a
 * register has to cut it off somewhere. Whatever is cut off is lost on every use, and the losses add up.
 */

/** Keep `fractionBits` binary digits after the point and drop the rest (chopping, not rounding), as a register does. */
export function chop(x: number, fractionBits: number): number {
  const scale = 2 ** fractionBits;
  return Math.trunc(x * scale) / scale;
}

/** How much is lost when `x` is chopped to `fractionBits` binary digits. */
export function chopError(x: number, fractionBits: number): number {
  return x - chop(x, fractionBits);
}

/** The binary digits of a fraction between 0 and 1, e.g. binaryDigits(0.1, 8) === '0.00011001'. */
export function binaryDigits(x: number, digits: number): string {
  let out = '0.';
  let rest = x;
  for (let i = 0; i < digits; i++) {
    rest *= 2;
    const bit = Math.floor(rest);
    out += bit;
    rest -= bit;
  }
  return out;
}
