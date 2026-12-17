import { useEffect, useState } from 'react';
import { useLocation, useSearch } from 'wouter';

import { onlySplitErrors } from '../model/operationForm.ts';
import type { FormSteps } from './FormFrame.tsx';

// The split's step is an entry of the history on the form's own address: the browser's back, the gesture of a phone and the arrow lead back to
// the expense's step with what was typed, the form staying mounted.
const SPLIT_STEP = 'etape=repartition';

/** What the entry of the split's step keeps in the history: the form's address, which a reload on that step goes back to. */
interface SplitEntry {
  readonly splitFrom: string;
}

/** What the entry of a form opened straight on its split's step keeps in the history, reloads included: its address. */
interface DirectEntry {
  readonly splitOf: string;
}

/** Where a form at `path` opens straight on its split's step, with the state its entry of the history needs. */
export const directSplit = (path: string): { readonly href: string; readonly state: DirectEntry } => ({
  href: `${path}?${SPLIT_STEP}`,
  state: { splitOf: path },
});

function isDirectEntryOf(value: unknown, path: string): boolean {
  return typeof value === 'object' && value !== null && (value as Partial<DirectEntry>).splitOf === path;
}

function isSplitEntryOf(value: unknown, path: string): boolean {
  return typeof value === 'object' && value !== null && (value as Partial<SplitEntry>).splitFrom === path;
}

/** Goes back one entry of the history, once the browser has. */
function historyBack(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener(
      'popstate',
      () => {
        resolve();
      },
      { once: true },
    );
    window.history.back();
  });
}

/** The split's step of a form: whether it shows, how to open and leave it, and what a save does around it. */
export interface SplitStepRoute {
  /** The address is that of the split's step, which shows unless the page was loaded on it (`shown`). */
  readonly open: boolean;
  readonly shown: boolean;
  /** The form was opened straight on the split's step (`directSplit`): leaving the step leaves the form, no step of its own being before it. */
  readonly direct: boolean;
  readonly start: () => void;
  /** To the expense's step, with what was typed. */
  readonly back: () => void;
  readonly steps: FormSteps;
}

export function useSplitStep(): SplitStepRoute {
  const [path, navigate] = useLocation();
  const open = new URLSearchParams(useSearch()).get('etape') === 'repartition';
  const direct = open && isDirectEntryOf(window.history.state, path);
  const start = () => {
    navigate(`${path}?${SPLIT_STEP}`, { state: { splitFrom: path } satisfies SplitEntry });
  };
  // Mounted on the split's step, by a reload or a copied link, the form has lost what was typed: it shows the expense's step, and leaves the split's
  // address for the form's entry before it when there is one, so that the history holds the form once.
  const [reloaded, setReloaded] = useState(open && !direct);
  if (reloaded && !open) {
    setReloaded(false);
  }
  useEffect(() => {
    if (reloaded) {
      if (isSplitEntryOf(window.history.state, path)) {
        window.history.back();
      } else {
        navigate(path, { replace: true });
      }
    }
  }, [reloaded, navigate, path]);
  // Opened straight on the split's step, its entry becomes that of the expense's step: the one before it in the history is another screen.
  const back = () => {
    if (direct) {
      navigate(path, { replace: true });
      return Promise.resolve();
    }
    return historyBack();
  };
  return {
    open,
    shown: open && !reloaded,
    direct,
    start,
    back: () => void back(),
    steps: {
      show: async (errors) => {
        if (open && !onlySplitErrors(errors)) {
          await back();
        } else if (!open && onlySplitErrors(errors)) {
          start();
        }
      },
      leave: () => (open && !direct ? historyBack() : Promise.resolve()),
    },
  };
}
