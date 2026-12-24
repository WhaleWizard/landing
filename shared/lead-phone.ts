/**
 * Only country-qualified numbers establish contact identity. Never guess a country
 * from the browser/IP or a ten-digit tail. Local/ambiguous input remains displayable.
 */
export function leadPhoneIdentity(raw?: string): string {
  const text = String(raw ?? '').trim();
  if (!/^(?:\+|00)[\d\s().-]+$/.test(text)) return '';
  const digits = text.replace(/^(?:\+|00)/, '').replace(/\D/g, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? '+' + digits : '';
}
