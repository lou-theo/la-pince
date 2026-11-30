import type { EmojiCatalog } from '@la-pince/core';
import { useEffect, useState } from 'react';

import { drawnCatalog } from '../model/emojiPicker.ts';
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
    const pixels = context.getImageData(0, 0, SIDE, SIDE).data;
    for (let index = 0; index < pixels.length; index += 4) {
      const [red, green, blue, alpha] = [pixels[index], pixels[index + 1], pixels[index + 2], pixels[index + 3]];
      if (alpha !== 0 && (red !== green || green !== blue)) {
        return true;
      }
    }
    return false;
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

/** The catalog of Unicode's emoji that this phone draws, `undefined` while it loads or when it could not: the suggestion then goes without it. */
export function useEmojiCatalog(): EmojiCatalog | undefined {
  const client = useApiClient();
  const [catalog, setCatalog] = useState<EmojiCatalog>();
  useEffect(() => {
    let current = true;
    void load(client).then((loaded) => {
      if (current && loaded !== undefined) {
        setCatalog(loaded);
      }
    });
    return () => {
      current = false;
    };
  }, [client]);
  return catalog;
}
