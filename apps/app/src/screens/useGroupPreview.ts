import type { GroupResponse } from '@la-pince/core';
import { useEffect, useRef } from 'react';

import { type PreviewContent, previewContent, previewIsStale, previewSource } from '../model/preview.ts';
import { type ApiClient, groupEmojiImageUrl } from '../sync/client.ts';
import { drawPreview } from './drawPreview.ts';

interface Options {
  readonly token: string;
  readonly group: GroupResponse | undefined;
  /** Whether `group` was read since the screen opened, rather than the copy kept on the phone. */
  readonly fresh: boolean;
  readonly client: Pick<ApiClient, 'sendPreview'>;
  /** Shows the group the server answered. */
  readonly apply: (group: GroupResponse) => void;
  /** Stands in for the canvas in the tests. */
  readonly draw?: (content: PreviewContent) => Promise<Blob | undefined>;
}

/**
 * Draws the picture of the group's link preview again and sends it, when the group read since the screen opened has none or one of another title,
 * icon or drawing, on an instance that keeps photos. Whoever renames the group or changes its icon redraws it at the answer, any member who opens the
 * group when it is out of date too. Each content is tried once per opening: a failure (offline, daily quota of KV) waits for the next opening, each
 * picture sent costing a write of KV.
 */
export function useGroupPreview(options: Options): void {
  const latest = useRef(options);
  const tried = useRef(new Set<string>());
  // One pass at a time, the last group seen judged once it ends: the answer of a pass shows the group again, and a rename may come meanwhile.
  const running = useRef(false);
  const again = useRef(false);
  const { group, fresh } = options;
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    const pass = async () => {
      const { token, group: current, fresh: read, client, apply, draw = drawPreview } = latest.current;
      if (current?.photos !== true || !read) {
        return;
      }
      const content = previewContent(current.title, current.icon, current.emoji ?? [], (id, image) => groupEmojiImageUrl(token, id, image));
      const wanted = await previewSource(content);
      const key = `${String(wanted.drawing)}/${wanted.source}`;
      if (!previewIsStale(current.preview, wanted) || tried.current.has(key)) {
        return;
      }
      tried.current.add(key);
      const image = await draw(content);
      const sent = image === undefined ? undefined : await client.sendPreview(token, image, wanted);
      if (sent?.ok === true) {
        // A content left then shown again (a rename undone) may be sent again; this one stays tried, should the answer not show it.
        tried.current = new Set([key]);
        apply(sent.value);
      }
    };
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    void (async () => {
      try {
        do {
          again.current = false;
          // A drawing the browser refuses waits for the next opening, as a picture not sent.
          await pass().catch(() => undefined);
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set by a render while the pass awaited.
        } while (again.current);
      } finally {
        running.current = false;
      }
    })();
  }, [group, fresh]);
}
