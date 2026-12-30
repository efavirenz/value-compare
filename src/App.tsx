import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Menu } from './Menu';
import { strings, type Lang, type Strings } from './i18n';
import {
  MAX_ITEMS,
  MIN_ITEMS,
  chooseDecimals,
  formatPercent,
  formatUnitPrice,
  itemLabel,
  rankItems,
  sanitizeDraft,
  sanitizeNumber,
  type RowData,
  type Unit,
} from './logic';
import { loadState, saveState, type PersistedState } from './storage';
import { applyTheme, type ThemeId } from './themes';

interface Row extends RowData {
  id: number;
}
type Field = 'price' | 'qty';

type ToastMsg =
  | { kind: 'offlineReady' }
  | { kind: 'cleared' }
  | { kind: 'itemDeleted'; label: string }
  | { kind: 'storageFailed' }
  | { kind: 'updateAvailable' }
  | { kind: 'updating' }
  | { kind: 'latest' }
  | { kind: 'checkFailed' }
  | { kind: 'maxItems' };

interface ToastState {
  seq: number;
  msg: ToastMsg;
  duration: number;
  /** Rows to restore when the user taps Undo. */
  undoRows?: Row[];
  /** Row whose price field receives focus after a successful Undo. */
  undoFocusId?: number;
}

/** Resolve a toast descriptor against the language that is current *now* (N-002). */
function toastText(msg: ToastMsg, t: Strings): string {
  switch (msg.kind) {
    case 'offlineReady':
      return t.offlineReady;
    case 'cleared':
      return t.cleared;
    case 'itemDeleted':
      return t.itemDeleted(msg.label);
    case 'storageFailed':
      return t.storageFailed;
    case 'updateAvailable':
      return t.updateAvailable;
    case 'updating':
      return t.updating;
    case 'latest':
      return t.latest;
    case 'checkFailed':
      return t.checkFailed;
    case 'maxItems':
      return t.maxItems;
  }
}

// Owner decision (F-008): a 10 s Undo window instead of a persistent toast.
const UNDO_MS = 10000;
const INFO_MS = 3000;

let nextRowId = 1;
const makeRow = (data?: Partial<RowData>): Row => ({
  id: nextRowId++,
  price: data?.price ?? '',
  qty: data?.qty ?? '',
});

const isEmptyRow = (r: RowData) => r.price === '' && r.qty === '';
const rowsEqual = (a: RowData[], b: RowData[]) =>
  a.length === b.length && a.every((row, i) => row.price === b[i].price && row.qty === b[i].qty);

function waitForInstalled(
  worker: ServiceWorker,
  timeoutMs = 20000,
): Promise<ServiceWorkerState | 'timeout'> {
  return new Promise((resolve) => {
    const done = (result: ServiceWorkerState | 'timeout') => {
      worker.removeEventListener('statechange', onChange);
      window.clearTimeout(timer);
      resolve(result);
    };
    const onChange = () => {
      if (worker.state !== 'installing') done(worker.state);
    };
    const timer = window.setTimeout(() => done('timeout'), timeoutMs);
    worker.addEventListener('statechange', onChange);
    onChange();
  });
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function App({ initial }: { initial: PersistedState }) {
  const [rows, setRows] = useState<Row[]>(() => initial.rows.map((r) => makeRow(r)));
  const [unit, setUnit] = useState<Unit>(initial.unit);
  const [lang, setLang] = useState<Lang>(initial.lang);
  const [theme, setTheme] = useState<ThemeId>(initial.theme);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [checking, setChecking] = useState(false);
  const [focusReq, setFocusReq] = useState<{ id: number; field: Field } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const t = strings[lang];
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const unitRefs = useRef(new Map<Unit, HTMLButtonElement>());
  const pageRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(rows);
  const toastFocused = useRef(false);
  const menuOpenRef = useRef(menuOpen);
  const toastSeq = useRef(0);
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const storageWarned = useRef(false);

  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      registration.current = reg;
    },
  });

  // ---- persistence & presentation -------------------------------------------------------------
  useEffect(() => {
    const success = saveState({ rows: rows.map(({ price, qty }) => ({ price, qty })), unit, lang, theme });
    if (!success && !storageWarned.current) {
      storageWarned.current = true;
      showToast({ kind: 'storageFailed' }, 5000);
    }
  }, [rows, unit, lang, theme]);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  // Synchronize state across multiple browser tabs (F-013)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'value-compare:state:v1' || e.key === null) {
        const latest = loadState();
        if (!rowsEqual(rowsRef.current, latest.rows)) {
          setRows(latest.rows.map((r) => makeRow(r)));
          setDraft({});
          dismissUndo(); // Prevent stale Undo snapshot from overwriting remote row edits (A1-03)
        }
        setUnit(latest.unit);
        setLang(latest.lang);
        setTheme(latest.theme);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    menuOpenRef.current = menuOpen;
    pageRef.current?.toggleAttribute('inert', menuOpen);
  }, [menuOpen]);

  // ---- toast ----------------------------------------------------------------------------------
  const showToast = (msg: ToastMsg, duration: number, undoRows?: Row[], undoFocusId?: number) => {
    toastSeq.current += 1;
    setToast({ seq: toastSeq.current, msg, duration, undoRows, undoFocusId });
  };
  const dismissUndo = () => setToast((cur) => (cur?.undoRows ? null : cur));

  const toastSeqValue = toast?.seq;
  const toastDuration = toast?.duration ?? 0;
  useEffect(() => {
    if (toastSeqValue === undefined) return;
    const timer = window.setTimeout(() => {
      setToast((cur) => (cur && cur.seq === toastSeqValue ? null : cur));
    }, toastDuration);
    return () => window.clearTimeout(timer);
  }, [toastSeqValue, toastDuration]);

  // Restore focus to the Add button when a toast (and its Undo action) disappears (N-003).
  // Track toast focus explicitly because React runs effect cleanup after removing the button
  // from the DOM, so document.activeElement === document.body cannot distinguish a focused
  // expiring toast from an unrelated focus state (A2-04).
  useEffect(() => {
    if (toastSeqValue === undefined) return;
    return () => {
      if (toastFocused.current || toastRef.current?.contains(document.activeElement)) {
        toastFocused.current = false;
        if (!menuOpenRef.current) addBtnRef.current?.focus();
      }
    };
  }, [toastSeqValue]);

  // ---- service worker messages ----------------------------------------------------------------
  useEffect(() => {
    if (offlineReady) {
      showToast({ kind: 'offlineReady' }, INFO_MS);
      setOfflineReady(false);
    }
  }, [offlineReady, setOfflineReady]);

  useEffect(() => {
    if (needRefresh) showToast({ kind: 'updateAvailable' }, 5000);
  }, [needRefresh]);

  const onVersionTap = async () => {
    if (checking) return;
    if (needRefresh) {
      setChecking(true);
      try {
        showToast({ kind: 'updating' }, INFO_MS);
        await updateServiceWorker(true);
      } catch {
        showToast({ kind: 'checkFailed' }, 4000);
      } finally {
        setChecking(false);
      }
      return;
    }
    let reg = registration.current;
    if (!reg && 'serviceWorker' in navigator) {
      try {
        reg = (await navigator.serviceWorker.getRegistration()) ?? undefined;
        if (reg) registration.current = reg;
      } catch {
        // SW registration lookup failed
      }
    }
    if (!reg) {
      showToast({ kind: 'checkFailed' }, INFO_MS);
      return;
    }
    setChecking(true);
    try {
      await reg.update();
      let installState: ServiceWorkerState | 'timeout' | undefined;
      if (reg.installing) installState = await waitForInstalled(reg.installing);
      if (reg.waiting) {
        showToast({ kind: 'updating' }, INFO_MS);
        await updateServiceWorker(true);
      } else if (installState === 'timeout' || installState === 'redundant') {
        showToast({ kind: 'checkFailed' }, 4000);
      } else {
        showToast({ kind: 'latest' }, INFO_MS);
      }
    } catch {
      showToast({ kind: 'checkFailed' }, 4000);
    } finally {
      setChecking(false);
    }
  };

  // ---- focus ----------------------------------------------------------------------------------
  useEffect(() => {
    if (!focusReq) return;
    inputRefs.current.get(`${focusReq.id}:${focusReq.field}`)?.focus();
    setFocusReq(null);
  }, [focusReq]);

  // ---- row actions ----------------------------------------------------------------------------
  const removeDraftsForRow = (id: number) => {
    setDraft((d) => {
      const prefix = `${id}:`;
      const keys = Object.keys(d).filter((key) => key.startsWith(prefix));
      if (keys.length === 0) return d;
      const next = { ...d };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  };

  const clearDraft = (id: number, field: Field) => {
    const key = `${id}:${field}`;
    setDraft((d) => {
      if (!(key in d)) return d;
      const next = { ...d };
      delete next[key];
      return next;
    });
  };

  const onChange = (id: number, field: Field, raw: string) => {
    const key = `${id}:${field}`;
    const value = sanitizeNumber(raw);
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    // Keep the sanitized text visible while it contains a separator (N-001 / A2-02);
    // the committed value above is already canonical, so ranking stays live.
    const draftValue = sanitizeDraft(raw);
    setDraft((d) => {
      const next = { ...d };
      if (draftValue !== null) next[key] = draftValue;
      else delete next[key];
      return next;
    });
    dismissUndo(); // Undo would overwrite what the user is typing now
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, index: number, field: Field) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearDraft(rows[index].id, field);
    if (field === 'price') {
      setFocusReq({ id: rows[index].id, field: 'qty' });
    } else if (rows[index + 1]) {
      setFocusReq({ id: rows[index + 1].id, field: 'price' });
    } else {
      e.currentTarget.blur();
    }
  };

  const addRow = () => {
    if (rows.length >= MAX_ITEMS) {
      showToast({ kind: 'maxItems' }, INFO_MS);
      return;
    }
    const row = makeRow();
    setRows([...rows, row]);
    setFocusReq({ id: row.id, field: 'price' });
    dismissUndo();
  };

  const clearAll = () => {
    if (rows.length === MIN_ITEMS && rows.every(isEmptyRow)) return;
    showToast({ kind: 'cleared' }, UNDO_MS, rows, rows[0]?.id);
    setRows(Array.from({ length: MIN_ITEMS }, () => makeRow()));
    setDraft({});
  };

  const deleteRow = (index: number) => {
    const target = rows[index];
    if (!target) return;
    const isLast = index === rows.length - 1;

    if (rows.length <= MIN_ITEMS && isLast) {
      // Minimum rows and last item: clear in place and wait at its price box.
      setFocusReq({ id: target.id, field: 'price' });
      if (isEmptyRow(target)) return;
      showToast({ kind: 'itemDeleted', label: itemLabel(index) }, UNDO_MS, rows, target.id);
      setRows(rows.map((r, i) => (i === index ? { ...r, price: '', qty: '' } : r)));
      removeDraftsForRow(target.id);
      return;
    }

    // Remove the row; later items move up and are relabelled by position.
    let next = rows.filter((_, i) => i !== index);
    while (next.length < MIN_ITEMS) next = [...next, makeRow()];
    const focusTarget = next[index] ?? next[next.length - 1];
    showToast({ kind: 'itemDeleted', label: itemLabel(index) }, UNDO_MS, rows, target.id);
    setRows(next);
    removeDraftsForRow(target.id);
    if (focusTarget) setFocusReq({ id: focusTarget.id, field: 'price' });
  };

  const undo = () => {
    const current = toast;
    if (!current?.undoRows) return;
    toastFocused.current = false;
    setRows(current.undoRows);
    setDraft({});
    if (current.undoFocusId !== undefined) setFocusReq({ id: current.undoFocusId, field: 'price' });
    setToast(null);
  };

  // ---- menu -----------------------------------------------------------------------------------
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    window.requestAnimationFrame(() => menuBtnRef.current?.focus());
  }, []);

  // ---- results --------------------------------------------------------------------------------
  const ranked = useMemo(() => rankItems(rows), [rows]);
  const bestIndexes = useMemo(
    () => new Set(ranked.filter((r) => r.rank === 1).map((r) => r.index)),
    [ranked],
  );
  const decimals = useMemo(() => chooseDecimals(ranked.map((r) => r.unitPrice)), [ranked]);

  return (
    <>
      <div className="page" ref={pageRef}>
        <header className="topbar">
          <button
            ref={menuBtnRef}
            type="button"
            className="icon-btn"
            aria-label={t.menu}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
          </button>
          <button
            type="button"
            className="version"
            aria-label={needRefresh ? t.versionAriaUpdate(__APP_VERSION__) : t.versionAria(__APP_VERSION__)}
            aria-busy={checking}
            onClick={onVersionTap}
          >
            v{__APP_VERSION__}
            {needRefresh && <span className="dot" aria-hidden="true" />}
          </button>
        </header>

        <main>
          <div className="cols head">
            <span />
            <span className="colhead">{t.price}</span>
            <div className="seg" role="radiogroup" aria-label={t.unitLabel}>
              {(['g', 'ml'] as Unit[]).map((u) => (
                <button
                  key={u}
                  ref={(el) => {
                    if (el) unitRefs.current.set(u, el);
                    else unitRefs.current.delete(u);
                  }}
                  type="button"
                  role="radio"
                  aria-checked={unit === u}
                  tabIndex={unit === u ? 0 : -1}
                  onClick={() => setUnit(u)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'ArrowRight' ||
                      e.key === 'ArrowDown' ||
                      e.key === 'ArrowLeft' ||
                      e.key === 'ArrowUp'
                    ) {
                      e.preventDefault();
                      const next = unit === 'g' ? 'ml' : 'g';
                      unitRefs.current.get(next)?.focus();
                      setUnit(next);
                    }
                  }}
                >
                  {u}
                </button>
              ))}
            </div>
            <span />
          </div>

          <div className="rows">
            {rows.map((row, index) => {
              const label = itemLabel(index);
              const isBest = bestIndexes.has(index);
              const priceKey = `${row.id}:price`;
              const qtyKey = `${row.id}:qty`;
              const setRef = (field: Field) => (el: HTMLInputElement | null) => {
                const key = `${row.id}:${field}`;
                if (el) inputRefs.current.set(key, el);
                else inputRefs.current.delete(key);
              };
              return (
                <div key={row.id} className={`row cols${isBest ? ' is-best' : ''}`}>
                  <span className="label">{label}</span>
                  <input
                    ref={setRef('price')}
                    className="field"
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="next"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={t.priceOf(label)}
                    value={draft[priceKey] ?? row.price}
                    onChange={(e) => onChange(row.id, 'price', e.target.value)}
                    onBlur={() => clearDraft(row.id, 'price')}
                    onKeyDown={(e) => onKeyDown(e, index, 'price')}
                  />
                  <input
                    ref={setRef('qty')}
                    className="field"
                    type="text"
                    inputMode="decimal"
                    enterKeyHint={rows[index + 1] ? 'next' : 'done'}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={t.qtyOf(label, unit)}
                    value={draft[qtyKey] ?? row.qty}
                    onChange={(e) => onChange(row.id, 'qty', e.target.value)}
                    onBlur={() => clearDraft(row.id, 'qty')}
                    onKeyDown={(e) => onKeyDown(e, index, 'qty')}
                  />
                  <button
                    type="button"
                    className="del"
                    aria-label={t.removeItem(label)}
                    onClick={() => deleteRow(index)}
                  >
                    <CloseIcon />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="actions">
            <button
              ref={addBtnRef}
              type="button"
              className="pill"
              onClick={addRow}
              aria-disabled={rows.length >= MAX_ITEMS}
            >
              {t.add}
            </button>
            <button type="button" className="pill clear" onClick={clearAll}>
              {t.clear}
            </button>
          </div>

          {ranked.length >= 2 && (
            <fieldset className="result">
              <legend id="result-legend">{t.result}</legend>
              <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="result-legend">
                <table aria-labelledby="result-legend">
                  <thead>
                    <tr>
                      <th scope="col">{t.rank}</th>
                      <th scope="col">{t.item}</th>
                      <th scope="col">{t.price}</th>
                      <th scope="col">
                        {t.unitPrice}
                        <small>{t.perUnit(unit)}</small>
                      </th>
                      <th scope="col">{t.vsBest}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map((r) => (
                      <tr key={r.index} className={r.rank === 1 ? 'best' : undefined}>
                        <td>{r.rank}</td>
                        <td>{r.label}</td>
                        <td>{r.priceText}</td>
                        <td>{formatUnitPrice(r.unitPrice, decimals)}</td>
                        <td>{formatPercent(r.pct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </fieldset>
          )}
        </main>
      </div>

      {menuOpen && (
        <Menu t={t} lang={lang} theme={theme} onLang={setLang} onTheme={setTheme} onClose={closeMenu} />
      )}

      {/* Persistent live region container for screen reader announcements (F-006) */}
      <div
        ref={toastRef}
        className={`toast${toast ? '' : ' is-hidden'}${menuOpen && toast?.undoRows ? ' is-behind-modal' : ''}`}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        onFocus={() => {
          toastFocused.current = true;
        }}
        onBlur={(e) => {
          if (!toastRef.current?.contains(e.relatedTarget as Node | null)) {
            toastFocused.current = false;
          }
        }}
      >
        {toast && (
          <>
            <span>{toastText(toast.msg, t)}</span>
            {toast.undoRows && (
              <button type="button" onClick={undo} disabled={menuOpen} tabIndex={menuOpen ? -1 : undefined}>
                {t.undo}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
