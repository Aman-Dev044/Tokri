/**
 * What a phone field keeps from a keystroke or a paste: digits only, at most
 * ten. Letters, spaces and dashes never reach the state, so the field cannot
 * show `e5` and then complain about it.
 *
 * A pasted `+91 98765 43210` or `098765 43210` arrives with a prefix the API
 * does not want; it is dropped only when the digits run past ten, so a typed
 * number that happens to start with 91 is left alone.
 */
export function phoneDigits(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91') && (raw.includes('+') || digits.length === 12)) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 10);
}
