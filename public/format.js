const currency = new Intl.NumberFormat('en-IN', { style:'currency', currency:'INR', minimumFractionDigits:0, maximumFractionDigits:2 });
const points = new Intl.NumberFormat('en-IN');
const escapeChars = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapeChars[char]);
export const price = paise => currency.format(paise / 100);
export const xp = amount => points.format(amount ?? 0);
export const profilePath = handle => '/u/' + encodeURIComponent(handle);
export const returnArrow = '<span class="direction" aria-hidden="true">↗</span>';

export function safeLink(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
