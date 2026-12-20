import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstallingScreen, SLOW_UPDATE_MS } from './UpdateScreen.tsx';

describe('the screen saying that a new version installs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('covers the app, says that it takes seconds, then that the connection is slow, and cannot be closed', () => {
    render(<InstallingScreen />);
    const dialog = screen.getByRole('dialog', { name: 'La Pince se met à jour' });
    expect(dialog).toHaveProperty('open', true);
    expect(screen.getByRole('status').textContent).toBe('Ça prend quelques secondes.');

    act(() => {
      vi.advanceTimersByTime(SLOW_UPDATE_MS - 1);
    });
    expect(screen.getByRole('status').textContent).toBe('Ça prend quelques secondes.');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('status').textContent).toBe('Connexion lente, encore un instant.');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toHaveProperty('open', true);
    act(() => {
      (dialog as HTMLDialogElement).close();
    });
    expect(dialog).toHaveProperty('open', true);
  });
});
