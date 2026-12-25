/**
 * Phone numbers are compared in WhatsApp's wa_id form: digits only, with the country code
 * (212612345678). A national number (0612345678) gets the default country code.
 * Returns null when the input cannot be a phone number, so a typo never matches someone else.
 */
export function normalizePhone(input: string, defaultCountryCode = '212'): string | null {
  const trimmed = input.trim();
  let digits = trimmed.replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = defaultCountryCode + digits.slice(1);
  if (!/^\d{8,15}$/.test(digits)) return null;
  return digits;
}

/** 212612345678 → +212 6•• ••• 678, for logs and screens that must not show a full number. */
export function maskPhone(waId: string): string {
  if (waId.length < 6) return '•••';
  return `+${waId.slice(0, 3)} ${waId.slice(3, 4)}•• ••• ${waId.slice(-3)}`;
}
