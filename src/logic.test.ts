import { describe, expect, it } from 'vitest';
import {
  chooseDecimals,
  formatPercent,
  formatUnitPrice,
  nearlyEqual,
  normalizeNumberText,
  parsePositive,
  rankItems,
  sanitizeDraft,
  sanitizeNumber,
} from './logic';

describe('sanitizeNumber', () => {
  it('normalizes decimal comma and keeps thousands separators', () => {
    expect(sanitizeNumber('1,5')).toBe('1.5');
    expect(sanitizeNumber('1,50')).toBe('1.50');
    expect(sanitizeNumber('1,')).toBe('1.');
    expect(sanitizeNumber('1,000')).toBe('1000');
    expect(sanitizeNumber('1,250.50')).toBe('1250.50');
    expect(sanitizeNumber('1.2.3')).toBe('1.23');
    expect(sanitizeNumber('١٢abc.5')).toBe('12.5');
  });

  it('converts Thai numerals to Arabic digits', () => {
    expect(sanitizeNumber('๑๒.๕')).toBe('12.5');
    expect(sanitizeNumber('๑,๐๐๐')).toBe('1000');
    expect(sanitizeNumber('๒๕๐')).toBe('250');
  });

  it('normalises full-width and other non-ASCII digits without changing magnitude (F-006)', () => {
    expect(sanitizeNumber('１２.５')).toBe('12.5');
    expect(sanitizeNumber('1。5')).toBe('1.5');
    expect(sanitizeNumber('1，5')).toBe('1.5');
    expect(sanitizeNumber('١٢٣')).toBe('123');
    expect(sanitizeNumber('۱۲۳')).toBe('123');
    expect(sanitizeNumber('١٫٥')).toBe('1.5');
  });

  it('treats a comma followed by exactly three digits as grouping (N-001)', () => {
    expect(sanitizeNumber('1,000')).toBe('1000');
    expect(sanitizeNumber('12,345')).toBe('12345');
    expect(sanitizeNumber('1234,567')).toBe('1234567');
    expect(sanitizeNumber('1,234,567')).toBe('1234567');
  });

  it('treats a comma followed by one or two digits, or at the end, as a decimal comma', () => {
    expect(sanitizeNumber('1,5')).toBe('1.5');
    expect(sanitizeNumber('1,50')).toBe('1.50');
    expect(sanitizeNumber('1,')).toBe('1.');
    expect(sanitizeNumber('1,00,000')).toBe('100000');
  });

  it('strips trailing units/text before grouping and treats leading-zero commas as decimals (A2-01)', () => {
    expect(sanitizeNumber('1,000 g')).toBe('1000');
    expect(sanitizeNumber('1,000ml')).toBe('1000');
    expect(sanitizeNumber('1,000 บาท')).toBe('1000');
    expect(sanitizeNumber('1,000a')).toBe('1000');
    expect(sanitizeNumber('0,500')).toBe('0.500');
    expect(sanitizeNumber('0,125')).toBe('0.125');
    expect(sanitizeNumber(',500')).toBe('.500');
    expect(sanitizeNumber('00,500')).toBe('00.500');
  });
});

describe('sanitizeDraft', () => {
  it('strips non-numeric chars, normalizes full-width commas, and preserves up to 12 value chars (A2-02)', () => {
    expect(sanitizeDraft('1,000abc')).toBe('1,000');
    expect(sanitizeDraft('１，０００')).toBe('1,000');
    expect(sanitizeDraft('100,000,000,000')).toBe('100,000,000,000');
    expect(sanitizeDraft('123.45')).toBeNull();
    expect(sanitizeDraft('123456789012,5')).toBeNull();
  });
});

describe('parsePositive', () => {
  it('rejects empty, dot and zero', () => {
    expect(parsePositive('')).toBeNull();
    expect(parsePositive('.')).toBeNull();
    expect(parsePositive('0')).toBeNull();
    expect(parsePositive('0.0')).toBeNull();
    expect(parsePositive('.5')).toBe(0.5);
    expect(parsePositive('5.')).toBe(5);
  });
});

describe('normalizeNumberText', () => {
  it('trims zeros', () => {
    expect(normalizeNumberText('012.500')).toBe('12.5');
    expect(normalizeNumberText('.5')).toBe('0.5');
    expect(normalizeNumberText('5.')).toBe('5');
  });
});

describe('rankItems', () => {
  it('matches the example in the brief', () => {
    const ranked = rankItems([
      { price: '10', qty: '10' },
      { price: '15', qty: '20' },
      { price: '25', qty: '31.25' },
    ]);
    expect(ranked.map((r) => [r.label, r.rank])).toEqual([
      ['B', 1],
      ['C', 2],
      ['A', 3],
    ]);
    const decimals = chooseDecimals(ranked.map((r) => r.unitPrice));
    expect(ranked.map((r) => formatUnitPrice(r.unitPrice, decimals))).toEqual(['0.75', '0.80', '1.00']);
    expect(formatPercent(ranked[0].pct)).toBe('0%');
    expect(Math.round(ranked[1].pct)).toBe(7);
    expect(Math.round(ranked[2].pct)).toBe(33);
  });

  it('uses competition ranking for ties', () => {
    const ranked = rankItems([
      { price: '10', qty: '10' },
      { price: '20', qty: '20' },
      { price: '30', qty: '20' },
    ]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 1, 3]);
    expect(ranked[1].pct).toBe(0);
  });

  it('treats floating point noise as equal', () => {
    const ranked = rankItems([
      { price: '0.3', qty: '1' },
      { price: '0.1', qty: '0.33333333333333' },
    ]);
    expect(ranked).toHaveLength(2);
    const third = rankItems([
      { price: '3', qty: '10' },
      { price: '0.3', qty: '1' },
    ]);
    expect(third.map((r) => r.rank)).toEqual([1, 1]);
  });

  it('ignores incomplete rows and needs two complete rows', () => {
    expect(rankItems([{ price: '10', qty: '' }, { price: '5', qty: '5' }])).toEqual([]);
    expect(rankItems([{ price: '10', qty: '0' }, { price: '5', qty: '5' }])).toEqual([]);
    expect(
      rankItems([
        { price: '10', qty: '10' },
        { price: '.', qty: '5' },
        { price: '5', qty: '10' },
      ]).map((r) => r.label),
    ).toEqual(['C', 'A']);
  });
});

describe('formatting', () => {
  it('uses adaptive decimals for tiny unit prices', () => {
    expect(chooseDecimals([0.0045, 0.006])).toBe(4);
  });

  it('adds decimals until different values look different', () => {
    const d = chooseDecimals([0.75, 0.7501]);
    expect(d).toBeGreaterThanOrEqual(4);
    expect(formatUnitPrice(0.75, d)).not.toBe(formatUnitPrice(0.7501, d));
  });

  it('keeps distinct sub-micro unit prices distinguishable (F-005)', () => {
    const ranked = rankItems([
      { price: '5', qty: '100000000' },
      { price: '5.1', qty: '100000000' },
    ]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2]);
    const d = chooseDecimals(ranked.map((r) => r.unitPrice));
    const texts = ranked.map((r) => formatUnitPrice(r.unitPrice, d));
    expect(texts[0]).not.toBe(texts[1]);
  });

  it('keeps distinct 1e-12 unit prices distinguishable', () => {
    const values = [1e-12, 2e-12];
    const d = chooseDecimals(values);
    expect(formatUnitPrice(values[0], d)).not.toBe(formatUnitPrice(values[1], d));
    expect(formatUnitPrice(values[0], d)).not.toContain('e');
    expect(formatUnitPrice(values[1], d)).not.toContain('e');
  });

  it('formats distinct sub-1e-12 unit prices in compact scientific notation without colliding (A1-01)', () => {
    const ranked = rankItems([
      { price: '0.0000000001', qty: '100000000000' },
      { price: '0.0000000001', qty: '200000000000' },
    ]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2]);
    const d = chooseDecimals(ranked.map((r) => r.unitPrice));
    const texts = ranked.map((r) => formatUnitPrice(r.unitPrice, d));
    expect(texts[0]).not.toBe(texts[1]);
    expect(texts[0]).toBe('5.00e-22');
    expect(texts[1]).toBe('1.00e-21');

    const close = [1e-20, 1.0001e-20];
    const closeD = chooseDecimals(close);
    const closeTexts = close.map((v) => formatUnitPrice(v, closeD));
    expect(closeTexts[0]).not.toBe(closeTexts[1]);
  });

  it('formats percentages', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.01)).toBe('+<0.1%');
    expect(formatPercent(0.3)).toBe('+0.3%');
    expect(formatPercent(6.6667)).toBe('+6.7%');
    expect(formatPercent(5)).toBe('+5%');
    expect(formatPercent(33.33)).toBe('+33%');
  });

  it('avoids scientific notation for extreme numbers', () => {
    expect(formatUnitPrice(1e22, 2)).not.toContain('e');
  });

  it('ignores overflowing unit prices and guards nearlyEqual/formatPercent against non-finite values (A1-06)', () => {
    const huge = '1' + '0'.repeat(308);
    const tiny1 = '0.' + '0'.repeat(307) + '1';
    const tiny2 = '0.' + '0'.repeat(307) + '2';
    expect(
      rankItems([
        { price: huge, qty: tiny1 },
        { price: huge, qty: tiny2 },
      ]),
    ).toEqual([]);
    expect(nearlyEqual(Infinity, Infinity)).toBe(false);
    expect(formatPercent(Number.NaN)).toBe('0%');
  });

  it('keeps minimumFractionDigits for >= 1e21 and guards significantDecimals against non-positive inputs (A2-13)', () => {
    const formatted = formatUnitPrice(1e21, 2);
    expect(formatted).not.toContain('e');
    expect(formatted).toMatch(/\.00$/);
    expect(chooseDecimals([0])).toBe(2);
    expect(chooseDecimals([-5])).toBe(2);
    expect(chooseDecimals([Number.NaN])).toBe(2);
  });
});
