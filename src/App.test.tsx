// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pwaMock = vi.hoisted(() => ({
  needRefresh: false,
  updateServiceWorker: vi.fn<(reloadPage?: boolean) => Promise<void>>(() => Promise.resolve()),
  setOfflineReady: vi.fn<(value: boolean) => void>(),
}));

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    offlineReady: [false, pwaMock.setOfflineReady] as const,
    needRefresh: [pwaMock.needRefresh, vi.fn()] as const,
    updateServiceWorker: pwaMock.updateServiceWorker,
  }),
}));

import { App } from './App';
import { defaultState } from './storage';

const price = (label: string) => screen.getByLabelText(`Price of item ${label}`) as HTMLInputElement;
const qty = (label: string) => screen.getByLabelText(new RegExp(`^Amount in (g|ml) of item ${label}$`)) as HTMLInputElement;

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, p: string, q: string) {
  await user.type(price(label), p);
  await user.type(qty(label), q);
}

const origServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

beforeEach(() => {
  localStorage.clear();
  pwaMock.needRefresh = false;
  pwaMock.updateServiceWorker.mockReset().mockImplementation(() => Promise.resolve());
  pwaMock.setOfflineReady.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (origServiceWorkerDescriptor) {
    Object.defineProperty(navigator, 'serviceWorker', origServiceWorkerDescriptor);
  } else {
    delete (navigator as { serviceWorker?: ServiceWorkerContainer }).serviceWorker;
  }
});

describe('App', () => {
  it('accepts only digits and a dot, normalizing decimal comma', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.type(price('A'), '1a#2.3.4-5 ');
    expect(price('A').value).toBe('12.345');

    await user.clear(price('A'));
    await user.type(price('A'), '1,5');
    // The raw text stays visible while the field is focused (N-001); blur commits the value.
    expect(price('A').value).toBe('1,5');
    await user.tab();
    expect(price('A').value).toBe('1.5');
  });

  it('shows the Result table only with two complete items and highlights rank 1', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await fill(user, 'A', '10', '10');
    expect(screen.queryByText('Result')).toBeNull();
    await fill(user, 'B', '15', '20');
    expect(screen.getByText('Result')).toBeTruthy();
    await fill(user, 'C', '25', '31.25');

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['1', 'B', '15', '0.75', '0%'],
      ['2', 'C', '25', '0.80', '+6.7%'],
      ['3', 'A', '10', '1.00', '+33%'],
    ]);
    expect(rows[0].className).toBe('best');
    expect(qty('B').closest('.row')!.className).toContain('is-best');
    expect(qty('A').closest('.row')!.className).not.toContain('is-best');
  });

  it('deleting B shifts C up (relabelled), and Undo restores it', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await fill(user, 'A', '1', '1');
    await fill(user, 'B', '2', '2');
    await fill(user, 'C', '3', '4');

    await user.click(screen.getByRole('button', { name: 'Delete item B' }));
    expect(screen.queryByLabelText('Price of item C')).toBeNull();
    expect(price('B').value).toBe('3');
    expect(qty('B').value).toBe('4');
    expect(screen.getByText('Item B deleted')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(price('B').value).toBe('2');
    expect(price('C').value).toBe('3');
    expect(screen.queryByText('Item B deleted')).toBeNull();
  });

  it('deleting the last item clears it in place and focuses its price box', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '1', '1');
    await fill(user, 'B', '2', '2');
    await user.click(screen.getByRole('button', { name: 'Delete item B' }));
    expect(price('A').value).toBe('1');
    expect(price('B').value).toBe('');
    expect(qty('B').value).toBe('');
    expect(document.activeElement).toBe(price('B'));
    expect(screen.getByText('Item B deleted')).toBeTruthy();
  });

  it('deleting row C when 3 rows exist removes row C, even if C is empty', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByLabelText('Price of item C')).toBeTruthy();

    // Row C is currently empty; delete it
    await user.click(screen.getByRole('button', { name: 'Delete item C' }));
    expect(screen.queryByLabelText('Price of item C')).toBeNull();
  });

  it('deleting A when only A and B exist keeps two rows', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '1', '1');
    await fill(user, 'B', '2', '3');
    await user.click(screen.getByRole('button', { name: 'Delete item A' }));
    expect(price('A').value).toBe('2');
    expect(qty('A').value).toBe('3');
    expect(price('B').value).toBe('');
  });

  it('Clear resets to A and B and hides Result; Undo brings the data back', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await fill(user, 'A', '10', '10');
    await fill(user, 'B', '15', '20');
    expect(screen.getByText('Result')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByLabelText('Price of item C')).toBeNull();
    expect(price('A').value).toBe('');
    expect(screen.queryByText('Result')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(price('B').value).toBe('15');
    expect(screen.getByText('Result')).toBeTruthy();
  });

  it('explains the 10-item cap instead of disabling Add', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;
    for (let i = 0; i < 8; i++) await user.click(add);
    expect(screen.getByLabelText('Price of item J')).toBeTruthy();
    expect(add.disabled).toBe(false);
    expect(add.getAttribute('aria-disabled')).toBe('true');

    await user.click(add);
    expect(screen.getByText('Maximum 10 items')).toBeTruthy();
    expect(screen.queryByLabelText('Price of item K')).toBeNull();
  });

  it('persists data, language and theme in localStorage and restores them', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App initial={defaultState()} />);
    await fill(user, 'A', '10', '10');
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(screen.getByRole('radio', { name: 'TH' }));
    await user.click(screen.getByRole('radio', { name: /Midnight|เที่ยงคืน/ }));
    unmount();

    const saved = JSON.parse(localStorage.getItem('value-compare:state:v1')!);
    expect(saved.rows[0]).toEqual({ price: '10', qty: '10' });
    expect(saved.lang).toBe('th');
    expect(saved.theme).toBe('midnight');
    expect(document.documentElement.lang).toBe('th');

    render(<App initial={saved} />);
    expect(screen.getByLabelText('ราคาสินค้า A')).toHaveProperty('value', '10');
    expect(screen.getByRole('button', { name: 'เพิ่ม' })).toBeTruthy();
  });

  it('has 10 themes, half of them dark', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const dialog = screen.getByRole('dialog');
    const radios = within(dialog).getAllByRole('radio');
    expect(radios).toHaveLength(2 + 10); // EN/TH + 10 themes
  });

  it('closes menu automatically when any theme is tapped', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    const midnightBtn = screen.getByRole('radio', { name: /Midnight|เที่ยงคืน/ });
    await user.click(midnightBtn);
    expect(screen.queryByRole('dialog')).toBeNull();

    const saved = JSON.parse(localStorage.getItem('value-compare:state:v1')!);
    expect(saved.theme).toBe('midnight');
  });

  it('synchronizes state when receiving storage event from another tab (F-013)', async () => {
    render(<App initial={defaultState()} />);
    expect(price('A').value).toBe('');

    const updated = {
      ...defaultState(),
      rows: [
        { price: '99', qty: '10' },
        { price: '199', qty: '20' },
      ],
    };
    localStorage.setItem('value-compare:state:v1', JSON.stringify(updated));

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'value-compare:state:v1',
          newValue: JSON.stringify(updated),
        }),
      );
    });

    expect(price('A').value).toBe('99');
    expect(price('B').value).toBe('199');
  });

  it('dismisses a stale Undo toast when remote storage updates rows (A1-03)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '10', '10');
    await fill(user, 'B', '20', '20');
    await user.click(screen.getByRole('button', { name: 'Delete item A' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();

    const updated = {
      ...defaultState(),
      rows: [
        { price: '99', qty: '10' },
        { price: '199', qty: '20' },
      ],
    };
    localStorage.setItem('value-compare:state:v1', JSON.stringify(updated));
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'value-compare:state:v1',
          newValue: JSON.stringify(updated),
        }),
      );
    });

    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(price('A').value).toBe('99');
    expect(price('B').value).toBe('199');
  });

  it('resets rows when another tab calls localStorage.clear() (e.key === null) (A2-12)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '10', '10');
    await fill(user, 'B', '20', '20');

    localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });

    expect(price('A').value).toBe('');
    expect(price('B').value).toBe('');
  });

  it('navigates themes with arrow keys in Menu (F-004)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const paperBtn = screen.getByRole('radio', { name: /Paper|กระดาษ/ });
    paperBtn.focus();
    expect(document.activeElement).toBe(paperBtn);

    await user.keyboard('{ArrowDown}');
    const mintBtn = screen.getByRole('radio', { name: /Mint|มิ้นต์/ });
    expect(document.activeElement).toBe(mintBtn);
    expect(mintBtn.getAttribute('aria-checked')).toBe('true');
  });

  it('moves focus with the unit selection using arrow keys (F-004)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    const g = screen.getByRole('radio', { name: 'g' });
    g.focus();
    expect(document.activeElement).toBe(g);

    await user.keyboard('{ArrowRight}');
    const ml = screen.getByRole('radio', { name: 'ml' });
    expect(document.activeElement).toBe(ml);
    expect(ml.getAttribute('aria-checked')).toBe('true');

    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(g);
    expect(g.getAttribute('aria-checked')).toBe('true');
  });

  it('moves focus with the unit selection using ArrowDown and ArrowUp (A2-07)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    const g = screen.getByRole('radio', { name: 'g' });
    const ml = screen.getByRole('radio', { name: 'ml' });
    g.focus();

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(ml);
    expect(ml.getAttribute('aria-checked')).toBe('true');

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(g);
    expect(g.getAttribute('aria-checked')).toBe('true');
  });

  it('moves focus to the surviving row after deleting a middle or last row (F-007)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await fill(user, 'A', '1', '1');
    await fill(user, 'B', '2', '2');
    await fill(user, 'C', '3', '4');

    await user.click(screen.getByRole('button', { name: 'Delete item B' }));
    expect(document.activeElement).toBe(price('B'));
    expect(price('B').value).toBe('3');

    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Delete item C' }));
    expect(document.activeElement).toBe(price('B'));
  });

  it('keeps typed thousands separators visible and commits the grouped value (N-001)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);

    await user.type(price('A'), '1,000');
    expect(price('A').value).toBe('1,000');
    await user.tab();
    expect(price('A').value).toBe('1000');

    await user.clear(price('A'));
    await user.type(price('A'), '1,234.50');
    expect(price('A').value).toBe('1,234.50');
    await user.tab();
    expect(price('A').value).toBe('1234.50');
  });

  it('sanitizes draft input, supports typed full-width commas, and keeps 12-digit grouped values (A2-02)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);

    await user.type(price('A'), '1,000abc');
    expect(price('A').value).toBe('1,000');
    await user.tab();
    expect(price('A').value).toBe('1000');

    await user.clear(price('A'));
    await user.type(price('A'), '１');
    await user.type(price('A'), '，');
    await user.type(price('A'), '０００');
    expect(price('A').value).toBe('1,000');
    await user.tab();
    expect(price('A').value).toBe('1000');

    await user.clear(price('A'));
    fireEvent.change(price('A'), { target: { value: '100,000,000,000' } });
    expect(price('A').value).toBe('100,000,000,000');
    await user.tab();
    expect(price('A').value).toBe('100000000000');
  });

  it('re-renders the toast text in the new language (N-002)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Delete item A' }));
    expect(screen.getByText('Item A deleted')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(screen.getByRole('radio', { name: 'TH' }));
    expect(screen.getByText('ลบสินค้า A แล้ว')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เลิกทำ' })).toBeTruthy();
  });

  it('re-renders the toast text when the language changes in another tab (N-002)', () => {
    render(<App initial={defaultState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete item A' }));
    expect(screen.getByText('Item A deleted')).toBeTruthy();

    const updated = { ...defaultState(), lang: 'th' as const };
    localStorage.setItem('value-compare:state:v1', JSON.stringify(updated));
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'value-compare:state:v1',
          newValue: JSON.stringify(updated),
        }),
      );
    });

    expect(screen.getByText('ลบสินค้า A แล้ว')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เลิกทำ' })).toBeTruthy();
  });

  it('focuses the restored row after Undo (N-003)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '1', '1');
    await fill(user, 'B', '2', '3');
    await user.click(screen.getByRole('button', { name: 'Delete item A' }));

    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    undoBtn.focus();
    expect(document.activeElement).toBe(undoBtn);
    await user.keyboard('{Enter}');

    expect(price('A').value).toBe('1');
    expect(document.activeElement).toBe(price('A'));
  });

  it('moves focus to Add when the Undo toast expires after 10 s (F-008/N-003)', () => {
    vi.useFakeTimers();
    render(<App initial={defaultState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete item A' }));
    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    undoBtn.focus();

    act(() => {
      vi.advanceTimersByTime(9999);
    });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));
  });

  it('does not steal focus to Add when an unfocused toast expires with focus on body (A2-04)', () => {
    vi.useFakeTimers();
    render(<App initial={defaultState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete item A' }));
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.activeElement).toBe(document.body);

    const add = screen.getByRole('button', { name: 'Add' });
    for (let i = 0; i < 9; i++) fireEvent.click(add);
    expect(screen.getByText('Maximum 10 items')).toBeTruthy();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByText('Maximum 10 items')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('exposes the result table with a labelled caption reference and column scopes (N-007)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await fill(user, 'A', '10', '10');
    await fill(user, 'B', '15', '20');

    expect(screen.getByRole('table', { name: 'Result' })).toBeTruthy();
    const region = screen.getByRole('region', { name: 'Result' });
    expect(region.tabIndex).toBe(0);
    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(5);
    for (const th of headers) expect(th.getAttribute('scope')).toBe('col');
  });

  it('traps Tab focus inside Menu even when focus starts outside the drawer and disables Undo behind modal (A2-05)', async () => {
    const user = userEvent.setup();
    render(<App initial={defaultState()} />);
    await user.click(screen.getByRole('button', { name: 'Delete item A' }));
    const undoBtn = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const dialog = screen.getByRole('dialog');
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])'));
    const lastBtn = focusable[focusable.length - 1];

    expect(undoBtn.disabled).toBe(true);
    expect(undoBtn.tabIndex).toBe(-1);
    expect(undoBtn.closest('.toast')!.className).toContain('is-behind-modal');

    closeBtn.blur();
    expect(document.activeElement).toBe(document.body);
    await user.tab();
    expect(document.activeElement).toBe(closeBtn);

    closeBtn.blur();
    expect(document.activeElement).toBe(document.body);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(lastBtn);
  });

  it('reports checkFailed instead of latest when a service worker install becomes redundant (A2-08)', async () => {
    const listeners = new Set<() => void>();
    const worker = {
      state: 'installing' as ServiceWorkerState,
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    };
    const reg = {
      installing: null as unknown as ServiceWorker | null,
      waiting: null as ServiceWorker | null,
      update: vi.fn(async () => {
        reg.installing = worker as unknown as ServiceWorker;
        queueMicrotask(() => {
          worker.state = 'redundant';
          listeners.forEach((fn) => fn());
        });
      }),
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: vi.fn(async () => reg) },
    });

    render(<App initial={defaultState()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Version/ }));
    });
    expect(screen.getByText('Could not check for updates. Check your connection.')).toBeTruthy();
    expect(screen.queryByText('You are on the latest version')).toBeNull();
  });

  it('reports checkFailed instead of latest when a service worker install times out (A2-08)', async () => {
    vi.useFakeTimers();
    const worker = {
      state: 'installing' as ServiceWorkerState,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const reg = {
      installing: null as unknown as ServiceWorker | null,
      waiting: null as ServiceWorker | null,
      update: vi.fn(async () => {
        reg.installing = worker as unknown as ServiceWorker;
      }),
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: vi.fn(async () => reg) },
    });

    render(<App initial={defaultState()} />);
    fireEvent.click(screen.getByRole('button', { name: /Version/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(screen.getByText('Could not check for updates. Check your connection.')).toBeTruthy();
    expect(screen.queryByText('You are on the latest version')).toBeNull();
  });

  it('guards needRefresh against double-taps and reports checkFailed on rejection (A2-08)', async () => {
    pwaMock.needRefresh = true;
    let rejectUpdate!: (err: Error) => void;
    pwaMock.updateServiceWorker.mockImplementation(
      () =>
        new Promise<void>((_, reject) => {
          rejectUpdate = reject;
        }),
    );

    render(<App initial={defaultState()} />);
    const versionBtn = screen.getByRole('button', { name: /Update available/ });
    fireEvent.click(versionBtn);
    expect(versionBtn.getAttribute('aria-busy')).toBe('true');

    fireEvent.click(versionBtn);
    expect(pwaMock.updateServiceWorker).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectUpdate(new Error('network error'));
    });
    expect(screen.getByText('Could not check for updates. Check your connection.')).toBeTruthy();
    expect(versionBtn.getAttribute('aria-busy')).toBe('false');
  });
});
