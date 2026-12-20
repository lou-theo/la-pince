import type { MemberId } from '@la-pince/core';
import { createContext, type KeyboardEvent, type ReactNode, use, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';

import type { ListFilter } from '../model/listFilter.ts';
import type { LinkKinds, LinkTarget } from '../model/statsLinks.ts';
import { Chevron } from './Chevron.tsx';
import styles from './Statistics.module.css';

/** A chart of the statistics whose elements a touch reads. */
export type ChartId = 'months' | 'paid' | 'partners' | 'sizes' | 'tags' | 'balances' | 'weeks';

/**
 * Where a touch leaves the element alone: on a touchable element, its link or its reading, or a zone that chooses by sliding (`keepTouch` spread on
 * it); a touch anywhere else lets it go.
 */
const KEEP = 'data-chart-touch';
export const keepTouch = { [KEEP]: '' } as const;

interface Touched {
  readonly chart: ChartId;
  readonly key: string;
  /** What the element was touched under: another filter or person forgets it, as the element may no longer be there. */
  readonly filter: ListFilter;
  readonly person: MemberId;
}

interface ChartTouch {
  readonly touched: Touched | undefined;
  readonly touch: (touched: { readonly chart: ChartId; readonly key: string } | undefined) => void;
  /** The filter of the list a link opens, and how many expenses (or operations, `asSet`) it counts. */
  readonly link: (target: LinkTarget, kinds?: LinkKinds) => { readonly filter: ListFilter; readonly count: number };
  /** Sets the filter of a link followed, before the list opens. */
  readonly follow: (filter: ListFilter) => void;
}

const ChartTouchContext = createContext<ChartTouch | undefined>(undefined);

/**
 * The touch of the charts of the statistics (docs/decisions/statistiques.md): a single element of a single chart touched at a time, let go by a
 * touch anywhere else in the page (opening a sheet included) or by Escape, and forgotten when the filter or the person shown changes.
 */
export function ChartTouchProvider({
  filter,
  person,
  link,
  follow,
  children,
}: {
  readonly filter: ListFilter;
  readonly person: MemberId;
  readonly link: ChartTouch['link'];
  readonly follow: ChartTouch['follow'];
  readonly children: ReactNode;
}): ReactNode {
  const [held, setHeld] = useState<Touched | undefined>(undefined);
  const touched = held?.filter === filter && held.person === person ? held : undefined;
  const engaged = touched !== undefined;
  useEffect(() => {
    if (!engaged) {
      return undefined;
    }
    // A click and not a press: scrolling the page lets nothing go.
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element && event.target.closest(`[${KEEP}]`) !== null)) {
        setHeld(undefined);
      }
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHeld(undefined);
      }
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [engaged]);
  const value = useMemo<ChartTouch>(
    () => ({
      touched,
      touch: (next) => {
        setHeld(next === undefined ? undefined : { ...next, filter, person });
      },
      link,
      follow,
    }),
    [touched, filter, person, link, follow],
  );
  return <ChartTouchContext value={value}>{children}</ChartTouchContext>;
}

function useTouchContext(): ChartTouch {
  const context = use(ChartTouchContext);
  if (context === undefined) {
    throw new Error('A chart of the statistics is drawn outside ChartTouchProvider.');
  }
  return context;
}

/**
 * The element touched of a chart, whatever its elements, and the touch of one or none: for a chart that chooses without a button per element (a
 * day among a year, by sliding), which keeps its zone from letting go by `keepTouch`.
 */
export function useChartSelection(chart: ChartId): { readonly touched: string | undefined; readonly touch: (key: string | undefined) => void } {
  const { touched, touch } = useTouchContext();
  return {
    touched: touched?.chart === chart ? touched.key : undefined,
    touch: (key) => {
      touch(key === undefined ? undefined : { chart, key });
    },
  };
}

/**
 * The touch of a chart whose elements are `keys`, in the order of the screen: which one is touched, among those shown, and the props of the button
 * of each. The chart is a single stop of the tab key, on the element touched or the first; the arrows of `orientation` move from one element to the
 * next and touch it, Enter or Space touches or lets go.
 */
export function useChartTouch(
  chart: ChartId,
  keys: readonly string[],
  orientation: 'horizontal' | 'vertical',
): {
  readonly touched: string | undefined;
  readonly buttonProps: (key: string) => {
    readonly type: 'button';
    readonly 'aria-pressed': boolean;
    readonly tabIndex: number;
    readonly 'data-touch-key': string;
    readonly [KEEP]: '';
    readonly onClick: () => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  };
} {
  const { touched: held, touch } = useTouchContext();
  const touched = held?.chart === chart && keys.includes(held.key) ? held.key : undefined;
  const stop = touched ?? keys[0];
  const [back, forth] = orientation === 'horizontal' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  return {
    touched,
    buttonProps: (key) => ({
      type: 'button',
      'aria-pressed': key === touched,
      tabIndex: key === stop ? 0 : -1,
      'data-touch-key': key,
      [KEEP]: '',
      onClick: () => {
        touch(key === touched ? undefined : { chart, key });
      },
      onKeyDown: (event) => {
        const step = event.key === back ? -1 : event.key === forth ? 1 : 0;
        const next = keys[keys.indexOf(key) + step];
        if (step === 0 || next === undefined) {
          return;
        }
        event.preventDefault();
        touch({ chart, key: next });
        const group = event.currentTarget.closest('[data-touch-chart]');
        [...(group?.querySelectorAll<HTMLElement>('[data-touch-key]') ?? [])].find((element) => element.dataset.touchKey === next)?.focus();
      },
    }),
  };
}

/** The props of the element that holds the buttons of a chart, which the arrows move within. */
export const touchGroup = (chart: ChartId) => ({ 'data-touch-chart': chart }) as const;

/** What a link opens: the filter of the list and how many expenses it counts. */
export type StatsLinkTarget = ReturnType<ChartTouch['link']>;

/** The filter of the list and the number of expenses a link opens, for an element touched. */
export function useStatsLink(): ChartTouch['link'] {
  return useTouchContext().link;
}

/**
 * The link of an element touched to its expenses in the list (`useStatsLink`), named by their number, or of a key figure in its own style
 * (`className`); none for no expense.
 */
export function StatsLink({
  link: { filter, count },
  text,
  className = styles.link,
}: {
  readonly link: StatsLinkTarget;
  readonly text: (count: number) => string;
  readonly className?: string | undefined;
}): ReactNode {
  const { follow } = useTouchContext();
  if (count === 0) {
    return null;
  }
  return (
    <Link
      className={className}
      href="/"
      onClick={() => {
        follow(filter);
      }}
      {...keepTouch}
    >
      {text(count)}
      <Chevron />
    </Link>
  );
}
