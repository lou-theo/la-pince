import { type CaptureVersion, jpegSize, type OperationId } from '@la-pince/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { type CaptureAbsence, captureAbsence, type CaptureProblem, type KeptCapture } from '../model/captureViewer.ts';
import { captureMissingSince, forgetCaptureMissing } from '../storage/device.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

/** Why a kept capture is not shown whole, and whether it may still come (decision of the import, point 35). */
export interface MissingCapture {
  readonly problem: CaptureProblem;
  readonly absence: CaptureAbsence;
}

/** A capture as this phone loaded it: what it has of it, the address of its picture, and why the rest is missing. */
interface Loaded {
  readonly kept: KeptCapture;
  readonly url?: string;
  readonly missing?: MissingCapture;
  readonly disabled?: true;
}

export interface KeptCaptures {
  /** The instance keeps no captures: nothing shows them. */
  readonly disabled: boolean;
  /** What this phone has of each capture loaded, by its version; the same map until a load ends. */
  readonly kept: ReadonlyMap<string, KeptCapture>;
  readonly picture: (key: string) => string | undefined;
  /** Why a capture loaded is not shown whole; none for one whole, or not loaded yet. */
  readonly missing: (key: string) => MissingCapture | undefined;
}

const NOTHING: ReadonlyMap<string, Loaded> = new Map();

/**
 * Loads the captures `versions` of a saved expense (`GroupView.loadCapture`), all together, those missing again when the network comes back. A
 * capture not found is judged from the first time this phone found it missing, kept across visits (`captureMissingSince`), not from when its
 * version was recorded: a phone stamps a version when it is entered, offline perhaps, long before its captures are sent.
 */
export function useKeptCaptures({
  view,
  operation,
  versions,
  online,
}: {
  readonly view: GroupView;
  readonly operation: OperationId;
  readonly versions: readonly CaptureVersion[];
  readonly online: boolean;
}): KeptCaptures {
  const [loaded, setLoaded] = useState(NOTHING);
  const urls = useRef(new Map<string, string>());
  const mounted = useMounted();
  const photos = view.edit.photos;
  const { loadCapture } = view;

  // What the network's return asks again: read once it is back, not as it renders.
  const current = useRef(loaded);
  useEffect(() => {
    current.current = loaded;
  }, [loaded]);
  const [load] = useState(() => async (wanted: readonly CaptureVersion[]) => {
    const results = await Promise.all(wanted.map(async (version) => [version, await loadOne(loadCapture, operation, version)] as const));
    if (!mounted.current) {
      for (const [, result] of results) {
        if (result.url !== undefined) {
          URL.revokeObjectURL(result.url);
        }
      }
      return;
    }
    for (const [version, result] of results) {
      const before = urls.current.get(version);
      if (before !== undefined) {
        URL.revokeObjectURL(before);
        urls.current.delete(version);
      }
      if (result.url !== undefined) {
        urls.current.set(version, result.url);
      }
    }
    setLoaded((shown) => new Map([...shown, ...results]));
  });

  useEffect(() => {
    const pictures = urls.current;
    return () => {
      for (const url of pictures.values()) {
        URL.revokeObjectURL(url);
      }
      pictures.clear();
    };
  }, []);

  // Once, as the form opens: the versions it opened with.
  const [opened] = useState(versions);
  useEffect(() => {
    if (photos && opened.length > 0) {
      void load(opened);
    }
  }, [photos, opened, load]);

  // The network back: the captures missing for a while are asked again.
  const wasOnline = useRef(online);
  useEffect(() => {
    const back = online && !wasOnline.current;
    wasOnline.current = online;
    if (back) {
      const again = opened.filter((version) => current.current.get(version)?.missing?.absence === 'passing');
      if (again.length > 0) {
        void load(again);
      }
    }
  }, [online, opened, load]);

  const kept = useMemo(() => new Map([...loaded].map(([version, entry]) => [version, entry.kept])), [loaded]);
  return {
    disabled: !photos || [...loaded.values()].some((entry) => entry.disabled === true),
    kept,
    picture: (key) => loaded.get(key)?.url,
    missing: (key) => loaded.get(key)?.missing,
  };
}

async function loadOne(load: GroupView['loadCapture'], operation: OperationId, version: CaptureVersion): Promise<Loaded> {
  const state = await load({ operation, version });
  const key = `${operation}/${version}`;
  switch (state.status) {
    case 'disabled':
      return { kept: {}, disabled: true };
    case 'unreadable':
      return { kept: {}, missing: { problem: 'unreadable', absence: 'lasting' } };
    case 'ready':
    case 'offline':
    case 'not_found': {
      const { reading, image } = state;
      const size = image === undefined ? undefined : jpegSize(new Uint8Array(await image.arrayBuffer()));
      // A picture whose size cannot be read cannot be framed: not shown, as one that is not a JPEG.
      if (image !== undefined && size === undefined) {
        return { kept: {}, missing: { problem: 'unreadable', absence: 'lasting' } };
      }
      const kept: KeptCapture = { ...(reading === undefined ? {} : { reading }), ...(size === undefined ? {} : { size }) };
      const url = image === undefined ? {} : { url: URL.createObjectURL(image) };
      if (state.status === 'ready') {
        forgetCaptureMissing(key);
        return { kept, ...url };
      }
      if (state.status === 'offline') {
        return { kept, ...url, missing: { problem: 'offline', absence: 'passing' } };
      }
      const now = Date.now();
      const absence = captureAbsence('notFound', { missingSince: captureMissingSince(key, now), now });
      return { kept, ...url, missing: { problem: 'notFound', absence } };
    }
  }
}
