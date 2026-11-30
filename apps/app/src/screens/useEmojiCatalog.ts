import type { EmojiCatalog } from '@la-pince/core';
import { useEffect, useReducer, useState } from 'react';

import { drawnCatalog, hasColor } from '../model/emojiPicker.ts';
import type { ApiClient } from '../sync/client.ts';
import { useApiClient } from '../sync/context.ts';

const SIDE = 20;

/**
 * Whether the phone draws an emoji in color, on a canvas: a character its fonts lack shows as a box or a glyph of one color. `undefined` without
 * a canvas (a test environment), every emoji being taken as drawn.
 */
function colorDrawing(): ((emoji: string) => boolean) | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = SIDE;
  canvas.height = SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    return undefined;
  }
  context.font = `${String(SIDE - 4)}px sans-serif`;
  context.textBaseline = 'top';
  context.fillStyle = '#000';
  return (emoji) => {
    context.clearRect(0, 0, SIDE, SIDE);
    context.fillText(emoji, 0, 0);
    return hasColor(context.getImageData(0, 0, SIDE, SIDE).data);
  };
}

// One load per client, shared by the screens that open after it; a failed load is tried again by the next screen.
const loads = new WeakMap<ApiClient, Promise<EmojiCatalog | undefined>>();

function load(client: ApiClient): Promise<EmojiCatalog | undefined> {
  const known = loads.get(client);
  if (known !== undefined) {
    return known;
  }
  const loading = client.fetchEmojiCatalog().then((result) => {
    if (!result.ok) {
      loads.delete(client);
      return undefined;
    }
    const draws = colorDrawing();
    return draws === undefined ? result.value : drawnCatalog(result.value, draws);
  });
  loads.set(client, loading);
  return loading;
}

export interface EmojiCatalogLoad {
  /** The catalog of Unicode's emoji that this phone draws, `undefined` while it loads or when it could not: the suggestion then goes without it. */
  readonly catalog: EmojiCatalog | undefined;
  /** The last load failed, `retry` trying again. */
  readonly failed: boolean;
  readonly retry: () => void;
}

/**
 * The catalog of Unicode's emoji, read once for the screens that open after it; `active` false waits before reading it (a screen that shows the
 * picker only once opened), the catalog read once kept.
 */
export function useEmojiCatalog(active = true): EmojiCatalogLoad {
  const client = useApiClient();
  const [catalog, setCatalog] = useState<EmojiCatalog>();
  const [failed, setFailed] = useState(false);
  const [attempt, nextAttempt] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    let current = true;
    void load(client).then((loaded) => {
      if (current) {
        if (loaded === undefined) {
          setFailed(true);
        } else {
          setCatalog(loaded);
        }
      }
    });
    return () => {
      current = false;
    };
  }, [client, attempt, active]);
  return {
    catalog,
    failed,
    retry: () => {
      setFailed(false);
      nextAttempt();
    },
  };
}
