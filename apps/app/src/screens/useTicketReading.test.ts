import type { ReceiptCaptureOcr } from '@la-pince/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTicketReading } from './useTicketReading.ts';

// The reader of the page, replaced: its loading is held, or fails, as each test says.
const loader = vi.hoisted(() => ({ load: undefined as (() => Promise<unknown>) | undefined }));
vi.mock('../ocr/ticketReader.ts', () => ({
  loadTicketReader: () => loader.load?.() ?? Promise.reject(new Error('no reader')),
}));

const ocr: ReceiptCaptureOcr = { width: 1, height: 1, page: { area: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [] }, prices: null };

function fakeReader() {
  return {
    readerKept: vi.fn(() => Promise.resolve(true)),
    readCapture: vi.fn(() => Promise.resolve({ ok: true as const, ocr })),
    readTicket: vi.fn(() => ({ kind: 'nothing' as const, captures: [] })),
    closeCaptureReader: vi.fn(() => Promise.resolve()),
  };
}

const picture = () => new File([new Uint8Array([1])], 'capture.png', { type: 'image/png' });

afterEach(() => {
  loader.load = undefined;
  vi.restoreAllMocks();
});

describe('useTicketReading', () => {
  it('starts no worker when the form closed while the reader was coming', async () => {
    const reader = fakeReader();
    let arrive: () => void = () => undefined;
    loader.load = () =>
      new Promise((resolve) => {
        arrive = () => {
          resolve(reader);
        };
      });
    const { result, unmount } = renderHook(() => useTicketReading({ today: '2026-12-07', online: true }));
    act(() => {
      result.current.add([picture()]);
    });
    unmount();
    await act(async () => {
      arrive();
      await Promise.resolve();
    });
    expect(reader.readerKept).not.toHaveBeenCalled();
    expect(reader.readCapture).not.toHaveBeenCalled();
  });

  it('says a reader that did not load, offline, then loads it again with the network', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { result, rerender } = renderHook(({ online }) => useTicketReading({ today: '2026-12-07', online }), {
      initialProps: { online: false },
    });
    act(() => {
      result.current.add([picture()]);
    });
    await waitFor(() => {
      expect(result.current.state.trouble).toBe('offline');
    });
    // Back online: the same capture is read, the reading no longer held by the failed load.
    const reader = fakeReader();
    loader.load = () => Promise.resolve(reader);
    rerender({ online: true });
    await waitFor(() => {
      expect(reader.readCapture).toHaveBeenCalledOnce();
    });
    expect(result.current.state.trouble).toBeUndefined();
  });

  it('says online a reader that did not load as one that failed', async () => {
    const { result } = renderHook(() => useTicketReading({ today: '2026-12-07', online: true }));
    act(() => {
      result.current.add([picture()]);
    });
    await waitFor(() => {
      expect(result.current.state.trouble).toBe('failed');
    });
  });
});
