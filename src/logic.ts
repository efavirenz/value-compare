export const MAX_ITEMS = 10;
export const MIN_ITEMS = 2;
export const MAX_INPUT_LENGTH = 12;
/** Relative tolerance used ONLY to decide whether two unit prices are "equal". Ranking uses full values. */
export const EQUALITY_TOLERANCE = 1e-9;

export type Unit = 'g' | 'ml';

export interface RowData {
  price: string;
  qty: string;
}

export interface RankedItem {
  index: number;
  label: string;
  priceText: string;
  price: number;
  qty: number;
  unitPrice: number;
  rank: number;
  /** Percentage more expensive than the best unit price (0 for rank 1). */
  pct: number;
}

/** Convert Thai, Arabic-Indic and Eastern Arabic-Indic digits to ASCII digits. */
function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code >= 0x0e50 && code <= 0x0e59) {
      out += String.fromCharCode(code - 0x0e50 + 48);
    } else if (code >= 0x0660 && code <= 0x0669) {
      out += String.fromCharCode(code - 0x0660 + 48);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String.fromCharCode(code - 0x06f0 + 48);
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeRaw(raw: string): string {
  // Normalise full-width digits/separators and map ideographic/Arabic decimal marks to ".",
  // then strip non-numeric characters so trailing units or spaces cannot break grouping rules.
  return toAsciiDigits(raw.normalize('NFKC').replace(/[。٫]/g, '.')).replace(/[^0-9.,]/g, '');
}

/**
 * Keep only digits 0-9 and a single decimal point.
 * NFKC and the digit maps normalise full-width and non-ASCII digits before anything is dropped,
 * so an unmappable character can never silently change the magnitude of a value.
 */
export function sanitizeNumber(raw: string): string {
  let normalized = normalizeRaw(raw);

  // Comma policy: a comma followed by exactly three digits with a non-zero integer prefix is
  // grouping; a comma with a leading-zero/empty prefix, 1-2 digits, or trailing is a decimal comma.
  if (normalized.includes('.')) {
    normalized = normalized.replace(/,/g, '');
  } else if (/^[1-9]\d{0,2}(,\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/,/g, '');
  } else {
    const parts = normalized.split(',');
    if (parts.length === 2) {
      normalized =
        /^[1-9]\d*$/.test(parts[0]) && /^\d{3}$/.test(parts[1]) ? parts.join('') : parts.join('.');
    } else if (parts.length > 2) {
      normalized = normalized.replace(/,/g, '');
    }
  }

  let out = '';
  let seenDot = false;
  for (const ch of normalized) {
    if (ch >= '0' && ch <= '9') {
      out += ch;
    } else if (ch === '.' && !seenDot) {
      seenDot = true;
      out += ch;
    }
  }
  return out.slice(0, MAX_INPUT_LENGTH);
}

/**
 * Sanitize an in-progress input string for display while focused.
 * Returns null when the normalized text has no comma (so the committed value is shown directly),
 * or keeps up to MAX_INPUT_LENGTH digits/decimal characters along with their grouping/decimal commas.
 */
export function sanitizeDraft(raw: string): string | null {
  const normalized = normalizeRaw(raw);
  if (!normalized.includes(',')) return null;
  let out = '';
  let valueChars = 0;
  let seenDot = false;
  for (const ch of normalized) {
    if (ch === ',') {
      if (valueChars < MAX_INPUT_LENGTH && out.length < MAX_INPUT_LENGTH * 2) out += ch;
    } else if (ch >= '0' && ch <= '9') {
      if (valueChars >= MAX_INPUT_LENGTH) break;
      out += ch;
      valueChars++;
    } else if (ch === '.' && !seenDot) {
      if (valueChars >= MAX_INPUT_LENGTH) break;
      seenDot = true;
      out += ch;
      valueChars++;
    }
  }
  return out.includes(',') ? out : null;
}

/** Returns a number > 0, or null when the text is empty, "." or zero. */
export function parsePositive(text: string): number | null {
  if (!/^\d*\.?\d*$/.test(text)) return null;
  const n = parseFloat(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function itemLabel(index: number): string {
  return String.fromCharCode(65 + index);
}

export function nearlyEqual(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= EQUALITY_TOLERANCE * Math.max(Math.abs(a), Math.abs(b));
}

/** "012.500" -> "12.5", ".5" -> "0.5", "5." -> "5" */
export function normalizeNumberText(text: string): string {
  const [intPart = '', fracPart = ''] = text.split('.');
  const int = intPart.replace(/^0+(?=\d)/, '') || '0';
  const frac = fracPart.replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/**
 * Ranks complete rows (price > 0 and quantity > 0) by unit price, cheapest first.
 * Competition ranking: equal unit prices share a rank (1, 1, 3). Returns [] if fewer than 2 complete rows.
 */
export function rankItems(rows: RowData[]): RankedItem[] {
  const items: RankedItem[] = [];
  rows.forEach((row, index) => {
    const price = parsePositive(row.price);
    const qty = parsePositive(row.qty);
    if (price === null || qty === null) return;
    const unitPrice = price / qty;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return;
    items.push({
      index,
      label: itemLabel(index),
      priceText: normalizeNumberText(row.price),
      price,
      qty,
      unitPrice,
      rank: 0,
      pct: 0,
    });
  });
  if (items.length < 2) return [];

  items.sort((a, b) => {
    const diff = a.unitPrice - b.unitPrice;
    return diff !== 0 ? diff : a.index - b.index;
  });

  const best = items[0].unitPrice;
  let groupStart = 0;
  items.forEach((item, i) => {
    if (i === 0 || !nearlyEqual(item.unitPrice, items[groupStart].unitPrice)) groupStart = i;
    item.rank = groupStart + 1;
    item.pct = item.rank === 1 ? 0 : (item.unitPrice / best - 1) * 100;
  });
  return items;
}

function significantDecimals(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 2;
  if (value < 1e-12) return 2;
  const decimals = 1 - Math.floor(Math.log10(value)); // two significant digits
  return Math.min(12, Math.max(2, decimals));
}

/** One shared decimal count for the unit-price column: at least 2, enough for 2 significant digits,
 *  and increased (up to 12) until genuinely different values no longer look identical. */
export function chooseDecimals(values: number[]): number {
  if (values.length === 0) return 2;
  let decimals = Math.max(...values.map(significantDecimals));
  const collides = (d: number) => {
    for (let i = 0; i < values.length; i++) {
      for (let j = i + 1; j < values.length; j++) {
        if (
          !nearlyEqual(values[i], values[j]) &&
          formatUnitPrice(values[i], d) === formatUnitPrice(values[j], d)
        ) {
          return true;
        }
      }
    }
    return false;
  };
  while (decimals < 12 && collides(decimals)) decimals++;
  return decimals;
}

export function formatUnitPrice(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0.00';
  if (value > 0 && value < 1e-12) {
    return value.toExponential(Math.min(9, Math.max(2, decimals)));
  }
  if (value >= 1e21) {
    return value.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: false,
    });
  }
  return value.toFixed(decimals);
}

/** 0 -> "0%", 6.67 -> "+6.7%", 33.3 -> "+33%" (1 decimal below 10%, whole numbers from 10%). */
export function formatPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct < 0.05) return '+<0.1%';
  if (pct < 10) return `+${parseFloat(pct.toFixed(1))}%`;
  return `+${Math.round(pct)}%`;
}
