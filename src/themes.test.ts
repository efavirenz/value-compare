import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { themes, type Theme } from './themes';

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function sRGBtoLin(c: number): number {
  const norm = c / 255;
  return norm <= 0.04045 ? norm / 12.92 : Math.pow((norm + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * sRGBtoLin(r) + 0.7152 * sRGBtoLin(g) + 0.0722 * sRGBtoLin(b);
}

function contrast(h1: string, h2: string): number {
  const l1 = luminance(h1);
  const l2 = luminance(h2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function mix(c1: string, p1: number, c2: string): string {
  const [r1, g1, b1] = hexToRgb(c1);
  const [r2, g2, b2] = hexToRgb(c2);
  const p = p1 / 100;
  const r = Math.round(r1 * p + r2 * (1 - p));
  const g = Math.round(g1 * p + g2 * (1 - p));
  const b = Math.round(b1 * p + b2 * (1 - p));
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

describe('Theme Contrast (WCAG 2.2 AA)', () => {
  it('has 10 themes, 5 light and 5 dark', () => {
    expect(themes).toHaveLength(10);
    expect(themes.filter((t) => !t.dark)).toHaveLength(5);
    expect(themes.filter((t) => t.dark)).toHaveLength(5);
  });

  themes.forEach((theme: Theme) => {
    describe(`Theme: ${theme.id}`, () => {
      it('satisfies text contrast on background (>= 4.5:1)', () => {
        expect(contrast(theme.vars.text, theme.vars.bg)).toBeGreaterThanOrEqual(4.5);
      });

      it('satisfies text contrast on surface (>= 4.5:1)', () => {
        expect(contrast(theme.vars.text, theme.vars.surface)).toBeGreaterThanOrEqual(4.5);
      });

      it('satisfies onBest contrast on best (>= 4.5:1)', () => {
        expect(contrast(theme.vars.onBest, theme.vars.best)).toBeGreaterThanOrEqual(4.5);
      });

      it('satisfies onDel contrast on del graphic (>= 3.0:1)', () => {
        expect(contrast(theme.vars.onDel, theme.vars.del)).toBeGreaterThanOrEqual(3.0);
      });

      it('satisfies pill.clear text contrast under color-mix (>= 4.5:1)', () => {
        const clearBg = mix(theme.vars.clear, 55, theme.vars.surface);
        expect(contrast(theme.vars.text, clearBg)).toBeGreaterThanOrEqual(4.5);
      });

      it('satisfies non-text border contrast on bg and surface (>= 3.0:1)', () => {
        // Must match the --border alpha in styles.css (65%).
        const borderOnBg = mix(theme.vars.line, 65, theme.vars.bg);
        const borderOnSurface = mix(theme.vars.line, 65, theme.vars.surface);
        expect(contrast(borderOnBg, theme.vars.bg)).toBeGreaterThanOrEqual(3.0);
        expect(contrast(borderOnSurface, theme.vars.surface)).toBeGreaterThanOrEqual(3.0);
      });
    });
  });
});

describe('CSS Invariants', () => {
  const css = readFileSync(resolve(__dirname, 'styles.css'), 'utf-8');

  it('preserves visible focus indicators on Rank-1 and standard input fields (A2-03)', () => {
    const fieldFocusIdx = css.indexOf('.field:focus {');
    const fieldFocusVisibleIdx = css.indexOf('.field:focus-visible {');
    expect(fieldFocusIdx).toBeGreaterThan(-1);
    expect(fieldFocusVisibleIdx).toBeGreaterThan(fieldFocusIdx);
    const focusVisibleBlock = css.slice(fieldFocusVisibleIdx, css.indexOf('}', fieldFocusVisibleIdx) + 1);
    expect(focusVisibleBlock).toContain('outline: 2px solid var(--text)');

    const bestFieldIdx = css.indexOf('.row.is-best .field {');
    const bestFieldFocusIdx = css.indexOf('.row.is-best .field:focus {');
    expect(bestFieldIdx).toBeGreaterThan(-1);
    expect(bestFieldFocusIdx).toBeGreaterThan(bestFieldIdx);
    const bestFocusBlock = css.slice(bestFieldFocusIdx, css.indexOf('}', bestFieldFocusIdx) + 1);
    expect(bestFocusBlock).toContain('border-color:');
    expect(bestFocusBlock).toContain('box-shadow:');
  });

  it('keeps unit toggle buttons at least 44x44px on 320px viewports (A2-09)', () => {
    const segBtnIdx = css.indexOf('.seg button {');
    expect(segBtnIdx).toBeGreaterThan(-1);
    const segBtnBlock = css.slice(segBtnIdx, css.indexOf('}', segBtnIdx) + 1);
    expect(segBtnBlock).toContain('min-width: 44px;');
    expect(segBtnBlock).toContain('min-height: 44px;');

    const narrowIdx = css.indexOf('@media (max-width: 359px)');
    expect(narrowIdx).toBeGreaterThan(-1);
    const narrowSlice = css.slice(narrowIdx, narrowIdx + 500);
    expect(narrowSlice).toContain('max(10px, env(safe-area-inset-left, 0px))');
    expect(narrowSlice).toContain('max(10px, env(safe-area-inset-right, 0px))');
    expect(narrowSlice).toContain('grid-template-columns: 2rem minmax(0, 1fr) minmax(0, 1fr) 2.75rem;');
    expect(narrowSlice).toContain('column-gap: 6px;');

    // Geometry check at 320px: 20px side padding, 32px label + 44px delete + 3*6px gaps = 94px.
    // Inside .seg: 1px*2 border + 3px*2 padding + 2px gap = 10px.
    const oneFr = (320 - 20 - (32 + 44 + 18)) / 2;
    const segButtonWidth = (oneFr - 10) / 2;
    expect(segButtonWidth).toBeGreaterThanOrEqual(44);
  });

  it('styles .pill[aria-disabled="true"] visually while keeping cursor: not-allowed on :disabled only (A2-10)', () => {
    const selector = ".pill[aria-disabled='true']";
    const idx = css.indexOf(selector);
    expect(idx).toBeGreaterThan(-1);
    const block = css.slice(idx, css.indexOf('}', idx) + 1);
    expect(block).toContain('opacity: 0.45;');
    expect(block).toContain('box-shadow: none;');
    expect(block).not.toContain('cursor: not-allowed');
  });
});

describe('Repository Invariants', () => {
  it('uses named exports only across src/ (A2-06)', () => {
    const files = readdirSync(__dirname).filter((f) => /\.(ts|tsx)$/.test(f));
    const offenders = files.filter((f) =>
      /^\s*export\s+default\b/m.test(readFileSync(resolve(__dirname, f), 'utf-8')),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps deploy.yml actions SHA-pinned and restricts write permissions to deploy job (A1-04)', () => {
    const workflow = readFileSync(resolve(__dirname, '../.github/workflows/deploy.yml'), 'utf-8');
    const usesLines = workflow.match(/uses:\s*\S+/g) ?? [];
    expect(usesLines.length).toBeGreaterThan(0);
    for (const line of usesLines) {
      expect(line).toMatch(/@[0-9a-f]{40}$/);
    }

    const deployIdx = workflow.indexOf('  deploy:');
    expect(deployIdx).toBeGreaterThan(-1);
    const beforeDeploy = workflow.slice(0, deployIdx);
    const deployJob = workflow.slice(deployIdx);

    expect(beforeDeploy).not.toContain('id-token: write');
    expect(beforeDeploy).not.toContain('pages: write');
    expect(beforeDeploy).not.toContain('actions/configure-pages');
    expect(deployJob).toContain('pages: write');
    expect(deployJob).toContain('id-token: write');
  });
});
