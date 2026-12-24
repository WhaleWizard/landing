// A click transfers the snapshot only inside this tab. No URL parameters, persistent
// storage, analytics event or form submission. Includes a fast path for a mounted home form.
export const CALCULATOR_BRIEF_READY = 'ww:calculator-brief-ready';
let pending = '';
export function offerCalculatorBrief(brief: string): void {
  pending = brief.trim().slice(0, 900);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CALCULATOR_BRIEF_READY));
}
export function takeCalculatorBrief(): string {
  const value = pending;
  pending = '';
  return value;
}
