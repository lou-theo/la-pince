import { type ReactNode, useEffect } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { notKeptCount } from '../model/keptCaptures.ts';
import type { CapturesNotKept } from '../sync/groupStore.ts';
import { Band, BandDetail, BandTitle, useBand } from './Band.tsx';

type Count = ReturnType<typeof notKeptCount>;

/**
 * The band that tells captures of a receipt not kept with their expense (refused, quota of the day spent, past ten), once: shown on the first
 * screen of the group out of a form, each report then dismissed (`onShown`); reports that come while it shows add to it. `nav`: the screen has
 * the menu at the bottom.
 */
export function CapturesNotKeptBand({
  reports,
  onShown,
  shown,
  nav,
}: {
  readonly reports: readonly CapturesNotKept[];
  readonly onShown: () => void;
  /** Whether the screen may show it: a form keeps the whole screen, and the band waits. */
  readonly shown: boolean;
  readonly nav: boolean;
}): ReactNode {
  // The reports themselves, not their sum: a revision may be told again, by each capture refused, with the same total.
  const [told, setTold] = useBand<readonly CapturesNotKept[]>();
  useEffect(() => {
    if (shown && reports.length > 0) {
      setTold((before) => [...(before ?? []), ...reports]);
      onShown();
    }
  }, [shown, reports, onShown, setTold]);
  if (told === undefined || !shown) {
    return null;
  }
  const band = notKeptCount(told);
  return (
    <Band nav={nav} alert>
      <BandTitle>{notKeptTitle(band)}</BandTitle>
      <BandDetail>{band.notKept === 1 ? m.captures_not_kept_detail_one() : m.captures_not_kept_detail()}</BandDetail>
    </Band>
  );
}

function notKeptTitle({ notKept, total }: Count): string {
  if (notKept === total) {
    return total === 1 ? m.captures_not_kept_only() : m.captures_not_kept_all({ count: String(total) });
  }
  return (notKept === 1 ? m.captures_not_kept_one : m.captures_not_kept)({ count: String(notKept), total: String(total) });
}
