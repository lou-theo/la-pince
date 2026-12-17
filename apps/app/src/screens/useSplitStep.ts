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
  readonly start: () => void;
  readonly back: () => void;
  readonly steps: FormSteps;
}

export function useSplitStep(): SplitStepRoute {
  const [path, navigate] = useLocation();
  const open = new URLSearchParams(useSearch()).get('etape') === 'repartition';
  const start = () => {
    navigate(`${path}?${SPLIT_STEP}`, { state: { splitFrom: path } satisfies SplitEntry });
  };
  // Mounted on the split's step, by a reload or a copied link, the form has lost what was typed: it shows the expense's step, and leaves the split's
  // address for the form's entry before it when there is one, so that the history holds the form once.
  const [reloaded, setReloaded] = useState(open);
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
  return {
    open,
    shown: open && !reloaded,
    start,
    back: () => void historyBack(),
    steps: {
      show: async (errors) => {
        if (open && !onlySplitErrors(errors)) {
          await historyBack();
        } else if (!open && onlySplitErrors(errors)) {
          start();
        }
      },
      leave: () => (open ? historyBack() : Promise.resolve()),
    },
  };
}
