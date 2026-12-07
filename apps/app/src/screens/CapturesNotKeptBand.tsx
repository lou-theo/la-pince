import { type ReactNode, useEffect } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import type { CapturesNotKept } from '../sync/groupStore.ts';
import { Band, BandDetail, BandTitle, useBand } from './Band.tsx';

interface Count {
  readonly notKept: number;
  readonly total: number;
}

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
  const [band, setBand] = useBand<Count>();
  useEffect(() => {
    if (shown && reports.length > 0) {
      setBand((before) =>
        reports.reduce(
          (count, report) => ({ notKept: count.notKept + report.notKept, total: count.total + report.total }),
          before ?? { notKept: 0, total: 0 },
        ),
      );
      onShown();
    }
  }, [shown, reports, onShown, setBand]);
  if (band === undefined || !shown) {
    return null;
  }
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
