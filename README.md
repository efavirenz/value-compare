# Value Compare

Mobile-first Progressive Web App for comparing the unit price of 2–10 products (e.g. while shopping at a supermarket).
React + TypeScript + Vite + `vite-plugin-pwa`. Works offline after the first load.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173/value-compare/
npm test           # unit + UI tests
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build (service worker active)
```

Requires Node.js 22 or newer (`engines` in `package.json`; CI uses Node 22).

## Deploy to GitHub Pages

1. Create a GitHub repository named `value-compare` and push this project to the `main` branch.
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml` (install, audit, test, build, deploy).
   The app is served at `https://<your-username>.github.io/value-compare/`.

The default base path is `/value-compare/`. Override it with `VITE_BASE` (for example `VITE_BASE=/my-repo/ npm run build`),
or edit the default in `vite.config.ts`. `VITE_BASE` must keep its leading and trailing slashes.

## Releasing a new version

- Bump `version` in `package.json`. The top-right badge shows major.minor only (`1.4.0` is shown as `v1.4`), so raise the
  **minor** number for any change users can see. Patch releases are for internal-only changes.
- `npm version minor --no-git-tag-version` updates `package.json` and both project-owned version fields in
  `package-lock.json` in one step. Do not edit third-party `"version"` entries in the lockfile.
- After deploying, tapping the version badge in the installed app checks for a new service worker
  and reloads into the latest version. If none exists it shows "You are on the latest version".
- Release checklist: `npm test`, `npm run build`, `npm audit --omit=dev`, then a production `npm run preview` check
  (offline reload and update flow).

## Install on iPhone

Open the site in Safari → Share → **Add to Home Screen**.

The status bar is intentionally opaque (`apple-mobile-web-app-status-bar-style: black`), because translucent white
status-bar glyphs are unreadable on the five light themes.

## Launch behaviour

- The Web App Manifest keeps `theme_color` and `background_color` at `#ffffff`; these govern the install splash and
  the very first paint only. A single manifest cannot follow the in-app theme.
- `applyTheme()` updates the runtime `<meta name="theme-color">` on every theme change, so browser chrome follows the
  selected theme after launch.
- The manifest allows any orientation; the layout supports portrait and landscape with safe-area insets.
- A sub-300 ms first-paint flash is possible on dark themes while the module script applies the stored theme.
- Manifest changes reach existing installs only after the browser refreshes the manifest (or the app is reinstalled).

## Input and calculation notes

- Unit price is `price ÷ quantity` at full precision; ranking compares the full values. Rounding happens only when the
  result is displayed.
- Non-numeric characters (spaces, units such as `g`, `ml`, or `บาท`) are stripped before comma grouping is evaluated.
  A comma followed by exactly three digits with a non-zero integer prefix is treated as a grouping separator
  (`1,000` → `1000`); a comma with a leading-zero or empty prefix (`0,500` → `0.500`, `,500` → `.500`), followed by
  one or two digits (`1,5` → `1.5`), or at the end is a decimal comma. Full-width digits, Thai digits, Arabic-Indic
  digits and the ideographic full stop are normalised before parsing.
- While a field is focused, text containing a separator is kept sanitized (non-numeric characters removed and
  full-width commas normalised, preserving up to 12 digits/decimal characters); the canonical sanitized value is
  committed on blur or Enter.
- Multi-tab edits are last-write-wins: another tab's saved state replaces the local draft. This is a known trade-off;
  see the release notes.

## Accessibility and browser support

- Text contrast is at least 4.5:1 on backgrounds and surfaces in all 10 themes; best-deal and destructive-action
  pairs meet their thresholds; non-text borders are at least 3:1.
- Interactive targets are at least 44 × 44 CSS px (inputs, unit toggle, delete, menu, version badge, toast actions).
- All controls are keyboard operable: rows, Add/Clear/Delete, Undo, unit toggle, the menu drawer and theme/language
  radio groups.
- iOS status-bar appearance and screen-reader announcement timing are platform behaviours and require device
  verification; the app does not claim those as verified in CI.
- Browser baseline: Chrome/Edge 111+, Safari/iOS 16.2+, Firefox 113+ for native `color-mix`. Older engines fall back
  to the solid `--line` border and the non-mixed button colours via `@supports`. `inert` requires iOS 15.5+;
  `100dvh` falls back to `100vh`.

## Dependency and security notes

- No third-party runtime requests: the app is self-hosted and the CSP allows only `'self'` scripts, styles and images
  (plus `data:` images). The meta policy also sets `base-uri 'none'`, `form-action 'none'` and `object-src 'none'`.
- `npm audit --omit=dev` is the CI gate and reports 0 vulnerabilities. `npm audit` (including dev tooling) reports
  advisories in the Vitest/Tinypool and Workbox build toolchain; they are build/test-time only and are accepted until
  a planned major toolchain upgrade. Do not run `npm audit fix --force` before a release.
- `workbox-window` is listed under `dependencies` because its code ships in the production bundle.

## Updates

### v1.5.0 (v1.5)

Audit remediation release (Phase 3):

- **Input & numeric correctness**: strip trailing units/text before comma grouping (`1,000 g` → `1000`) and treat
  leading-zero/empty-prefix commas as decimals (`0,500` → `0.500`, `,500` → `.500`); sanitize focused draft input,
  normalise typed full-width commas (`１，０００`), and preserve 12-digit grouped values without truncation. Format
  distinct sub-`1e-12` unit prices in compact scientific notation (`5.00e-22`, `1.00e-21`), preserve
  `minimumFractionDigits` at `≥ 1e21`, and guard `rankItems`/`nearlyEqual`/`formatPercent`/`significantDecimals`
  against overflowing or non-finite values.
- **Accessibility & keyboard UX**: restore visible focus rings on Rank-1 and standard inputs; stop expiring unfocused
  toasts from stealing focus to `Add`; trap `Tab`/`Shift+Tab` inside `Menu` even when focus starts outside the drawer
  and disable/lower the Undo button behind `aria-modal="true"`; support `ArrowUp`/`ArrowDown` on the unit
  `radiogroup`; keep unit-toggle buttons ≥ 44×44 px on 320 px viewports; style `aria-disabled="true"` on `Add`;
  make the horizontally scrollable result table wrapper keyboard-focusable (`tabIndex={0}`, `role="region"`).
- **Resilience & multi-tab sync**: dismiss stale Undo snapshots when remote storage updates rows (while preserving
  translated Undo when only language/theme/unit changes); handle `localStorage.clear()` (`e.key === null`); report
  failed/timed-out service worker installs as `checkFailed` instead of `latest`, and guard `needRefresh` updates
  against double-taps and rejections.
- **Code invariants & CI security**: convert `App`, `Menu`, and `ErrorBoundary` to named exports (enforced by tests);
  restrict `.github/workflows/deploy.yml` top-level permissions to `contents: read`, remove unused
  `actions/configure-pages`, and scope `pages: write` / `id-token: write` strictly to the `deploy` job.

### v1.4.0 (v1.4)

Audit remediation release:

- **Input correctness**: typed thousands separators no longer turn `1,000` into `1.000`; full-width, Thai,
  Arabic-Indic and ideographic numeric input is normalised without changing magnitude. Very small but distinct unit
  prices no longer display identically.
- **Accessibility**: borders meet 3:1 in all 10 themes; unit-toggle buttons are 44 px tall; arrow keys move focus with
  the unit selection; deleting a middle row restores focus to the surviving row; Undo returns focus to the restored
  row; the result table has a labelled caption reference and column scopes; the live region stays exposed while empty.
- **Undo window**: the Undo toast now stays for 10 seconds. Informational toasts keep their 3–5 second timers.
- **Toast language**: toast text follows the current language, including a language change from another tab.
- **PWA polish**: manifest orientation is `any`; iOS uses an opaque status bar; icons use relative paths; the CSP
  gains `base-uri`, `form-action` and `object-src`; the 10-item cap explains itself instead of disabling Add.

### v1.3.0 (v1.3)

- **Menu & Theming UX**:
  - Automatically close the hamburger menu drawer when a user taps any theme option, allowing immediate view of the newly applied theme on the comparison screen.

### v1.2.0 (v1.2)

Comprehensive audit validation and remediation release improving calculation correctness, accessibility, theming contrast, resilience, and PWA reliability:

- **Calculation & Input Sanitization**:
  - Smart decimal comma handling (`1,5` → `1.5`) while preserving standard thousands grouping (`1,000` → `1000`).
  - Thai numeral input support (`๐-๙` normalized to `0-9`).
  - Mathematical strict weak ordering comparator in ranking items to prevent non-transitive sort instability.
  - Formatted unit price magnitude guard for numbers $\ge 10^{21}$.
- **Accessibility & Mobile UX**:
  - Fixed row deletion trap when deleting the last row (`N-001`).
  - Corrected menu drawer focus theft; focus remains on the selected theme/language option.
  - Added roving `tabIndex` and keyboard arrow-key navigation for theme options and unit toggle.
  - Added modal keyboard focus trap and Escape key handler for the menu drawer.
  - Persistent screen-reader live region (`role="status" aria-live="polite"`) for reliable toast announcements.
  - Expanded interactive targets (`.del`, `.version`, `.icon-btn`, `.seg`, `.toast button`) to 44 × 44 CSS px.
  - Added horizontal safe area insets (`max(18px, env(safe-area-inset-*))`) for landscape mobile devices.
- **Theming & WCAG 2.2 AA Contrast**:
  - Deepened Paper theme best-deal green (`#0b753a`) and Plum theme clear button (`#e880a4`); text, best-deal and
    destructive-action pairs meet their WCAG 2.2 AA thresholds in all 10 themes.
- **Resilience & Storage**:
  - Added React 18 top-level `ErrorBoundary` with localized crash screen and state reset capability.
  - Graceful handling and user-facing warning toast on `QuotaExceededError` during `saveState()`.
  - Multi-tab state synchronization via `storage` event listener.
- **PWA & CI/CD**:
  - Eliminated duplicate asset precaching in `dist/sw.js` (reduced precache from 16 to 10 entries).
  - Added Web App Manifest `id` member.
  - Added `apple-mobile-web-app-status-bar-style` and Content-Security-Policy (CSP) meta tags.
  - Pinned GitHub Actions to immutable 40-character commit SHAs and added automated CI `npm audit --omit=dev` verification.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/logic.ts` | Number sanitising (Unicode digits, grouping/decimal commas), unit price, competition ranking, formatting |
| `src/App.tsx` | Main screen: rows, Add/Clear/Delete/Undo, draft buffer, Result table, multi-tab sync, update check |
| `src/Menu.tsx` | Hamburger drawer: language (EN/TH) and 10 themes (5 light, 5 dark) with roving focus |
| `src/ErrorBoundary.tsx` | Top-level crash boundary with app reset capability |
| `src/themes.ts`, `src/i18n.ts`, `src/storage.ts` | Theme palettes, texts, Local Storage persistence |
| `src/*.test.ts(x)` | Vitest unit and component tests (logic, UI, contrast matrix, error boundary) |
| `scripts/generate-icons.py` | Regenerates the icons in `public/` (needs Pillow) |
