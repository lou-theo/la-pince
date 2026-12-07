import type { ReceiptCaptureRead } from '@la-pince/core';
import { useEffect, useReducer, useRef } from 'react';

import { capturesReducer, nextToRead, noCaptures, type TicketCaptures } from '../model/ticketCaptures.ts';
import { loadTicketReader, type TicketReader } from '../ocr/ticketReader.ts';
import type { CaptureToKeep } from '../sync/captures.ts';
import { useMounted } from './useMounted.ts';

interface TicketReadingOptions {
  /** The day a capture without a year is read against. */
  readonly today: string;
  /** Whether the app has a network: a reading stopped offline starts again with it. */
  readonly online: boolean;
  /**
   * The captures a saved expense keeps, those with their reading on this phone, by their keys: the order is read on them first, then on those
   * added. The same array until they change.
   */
  readonly kept?: readonly { readonly key: string; readonly reading: ReceiptCaptureRead }[];
}

export interface TicketReading {
  readonly state: TicketCaptures;
  /** The address of a capture's picture, for its thumbnail. */
  readonly picture: (key: string) => string | undefined;
  readonly add: (files: readonly File[]) => void;
  /** Takes out a capture by its cross, with the read lines that go with it, which the band says. */
  readonly remove: (key: string, removedLines: number) => void;
  /** Closes the message of the captures nothing was recognized on. */
  readonly acknowledge: () => void;
  /** Takes out every capture: the expense goes back to a plain one. */
  readonly clear: () => void;
  /**
   * The captures to keep with the expense, by their keys, each reduced once whatever the number of tries to save; `lost` counts those that could
   * not be reduced, nor read, which the expense is saved without.
   */
  readonly keep: (keys: readonly string[]) => Promise<{ readonly captures: readonly CaptureToKeep[]; readonly lost: number }>;
}

type Files = Map<string, { readonly file: File; readonly url: string }>;

/** A capture let go: its picture's address freed. */
function forget(files: Files, key: string): void {
  const entry = files.get(key);
  if (entry !== undefined) {
    URL.revokeObjectURL(entry.url);
    files.delete(key);
  }
}

/**
 * The reading of the captures of an expense with a receipt (decision of the import, point 3): one capture at a time by the reader of the
 * page, imported at the first capture; after each, the order read on all those read so far (`state.reading`), for the form, whose fields fill as
 * the reading goes. Offline without the reader kept, the reading waits for the network; the reader is stopped when the form goes. The captures live in the
 * memory of the page only.
 */
const NONE: NonNullable<TicketReadingOptions['kept']> = [];

export function useTicketReading({ today, online, kept = NONE }: TicketReadingOptions): TicketReading {
  const [state, dispatch] = useReducer(capturesReducer, noCaptures);
  const files = useRef<Files>(new Map());
  const reader = useRef<TicketReader>(undefined);
  const busy = useRef(false);
  const reduced = useRef(new Map<string, Promise<CaptureToKeep | undefined>>());
  const mounted = useMounted();

  useEffect(() => {
    const pictures = files.current;
    return () => {
      for (const { url } of pictures.values()) {
        URL.revokeObjectURL(url);
      }
      pictures.clear();
      void reader.current?.closeCaptureReader();
    };
  }, []);

  // One capture at a time: the next one once the last is read.
  useEffect(() => {
    const next = nextToRead(state);
    const entry = next === undefined ? undefined : files.current.get(next.key);
    if (busy.current || next === undefined || entry === undefined) {
      return;
    }
    busy.current = true;
    const first = state.captures.every((capture) => capture.ocr === undefined);
    const { key } = next;
    // Read again after each wait, the form may have gone meanwhile.
    const gone = () => !mounted.current;
    void (async () => {
      const module = (reader.current ??= await loadTicketReader());
      // The form gone while the reader came: no worker started that nothing would stop.
      if (gone()) {
        return;
      }
      if (first && !(await module.readerKept())) {
        if (gone()) {
          return;
        }
        dispatch({ type: 'prepare', key });
      }
      const result = await module.readCapture(entry.file);
      if (gone()) {
        return;
      }
      busy.current = false;
      if (result.ok) {
        dispatch({ type: 'read', key, ocr: result.ocr });
      } else if (result.error === 'unreadable') {
        forget(files.current, key);
        dispatch({ type: 'invalid', keys: [key] });
      } else {
        dispatch({ type: 'trouble', key, trouble: result.error });
      }
    })().catch(() => {
      // The reading of the captures not loaded: offline before the phone kept it, read again with the network; online, a version gone from the
      // server, said as a reader that failed, with its way out.
      busy.current = false;
      if (!gone()) {
        dispatch({ type: 'trouble', key, trouble: navigator.onLine ? 'failed' : 'offline' });
      }
    });
  }, [state, mounted]);

  // After each capture read or taken out, the order read on those read so far; a capture nothing was recognized on leaves first.
  const { captures } = state;
  const hadReading = state.reading !== undefined;
  useEffect(() => {
    const module = reader.current;
    const read = captures.flatMap((capture) => (capture.ocr === undefined ? [] : [{ key: capture.key, ocr: capture.ocr }]));
    if (module === undefined || (read.length === 0 && !hadReading)) {
      return;
    }
    const reading = module.readTicket(
      read.map((capture) => capture.ocr),
      today,
      kept.map((capture) => capture.reading),
    );
    const unrecognized = read.filter((_, index) => reading.captures[kept.length + index]?.status === 'unrecognized').map((capture) => capture.key);
    if (unrecognized.length > 0) {
      for (const key of unrecognized) {
        forget(files.current, key);
      }
      dispatch({ type: 'invalid', keys: unrecognized });
      return;
    }
    const keptKeys = kept.map((capture) => capture.key);
    // An import keeps none: its captures are all read here.
    dispatch({
      type: 'reading',
      reading,
      keys: [...keptKeys, ...read.map((capture) => capture.key)],
      ...(kept.length === 0 ? {} : { kept: keptKeys }),
    });
  }, [captures, hadReading, today, kept]);

  // The network back: a reading stopped offline starts again. On the way back only, the reader having said offline while the app thought it online
  // (a browser that says offline with the server answering) would otherwise be asked again and again.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) {
      dispatch({ type: 'retry' });
    }
    wasOnline.current = online;
  }, [online]);

  return {
    state,
    picture: (key) => files.current.get(key)?.url,
    add: (chosen) => {
      const keys = chosen.map((file) => {
        const key = crypto.randomUUID();
        files.current.set(key, { file, url: URL.createObjectURL(file) });
        return key;
      });
      dispatch({ type: 'add', keys });
    },
    remove: (key, removedLines) => {
      forget(files.current, key);
      dispatch({ type: 'remove', key, removedLines });
    },
    acknowledge: () => {
      dispatch({ type: 'acknowledge' });
    },
    clear: () => {
      for (const key of [...files.current.keys()]) {
        forget(files.current, key);
      }
      dispatch({ type: 'clear' });
    },
    keep: async (keys) => {
      // Taken before the first wait: a form left during a reduction frees the files, and the expense is still saved with all its captures.
      const module = reader.current;
      const chosen = keys.map((key) => ({
        key,
        file: files.current.get(key)?.file,
        ocr: state.captures.find((capture) => capture.key === key)?.ocr,
      }));
      const brought: CaptureToKeep[] = [];
      let lost = 0;
      // One after the other: each reduction holds a canvas, which the iPhone caps for the whole page.
      for (const { key, file, ocr } of chosen) {
        let reduction: Promise<CaptureToKeep | undefined> | undefined = reduced.current.get(key);
        if (reduction === undefined && file !== undefined && ocr !== undefined && module !== undefined) {
          // A reduction that throws is lost like one the browser refuses: the expense is saved without that capture, and says so.
          reduction = module.keepCapture(file, ocr, today).catch(() => undefined);
          reduced.current.set(key, reduction);
        }
        const capture = await reduction;
        if (capture === undefined) {
          lost += 1;
        } else {
          brought.push(capture);
        }
      }
      return { captures: brought, lost };
    },
  };
}
