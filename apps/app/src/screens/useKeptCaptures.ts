import { type CaptureVersion, jpegSize, type OperationId } from '@la-pince/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { type CaptureAbsence, captureAbsence, type CaptureProblem, type KeptCapture, PASSING_ABSENCE_MS } from '../model/captureViewer.ts';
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
  /** Not found for a while: when to ask again, the last time once it would be lost for good. */
  readonly retryAt?: number;
  readonly disabled?: true;
}

// Asked again while not found for a while: a capture just sent shows within a minute or two.
const RETRY_MS = 60 * 1000;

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

  // Mirrors `loaded` for the network's return, which reads it without running again on every load.
  const current = useRef(loaded);
  useEffect(() => {
    current.current = loaded;
  }, [loaded]);
  // Each load of a capture numbered: once a later one has started, an earlier answer is dropped, never shown over it.
  const loads = useRef(new Map<string, number>());
  // Frozen with the first `loadCapture` and `operation`: `GroupHome` builds a new `loadCapture` at each render, which would load again each time.
  const [load] = useState(() => async (wanted: readonly CaptureVersion[]) => {
    const numbered = wanted.map((version) => {
      const number = (loads.current.get(version) ?? 0) + 1;
      loads.current.set(version, number);
      return [version, number] as const;
    });
    const answered = await Promise.all(
      numbered.map(async ([version, number]) => [version, number, await loadOne(loadCapture, operation, version)] as const),
    );
    const results = answered.flatMap(([version, number, result]) => {
      if (mounted.current && loads.current.get(version) === number) {
        return [[version, result] as const];
      }
      if (result.url !== undefined) {
        URL.revokeObjectURL(result.url);
      }
      return [];
    });
    if (results.length === 0) {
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

  // A capture not found for a while, asked again until it shows or is lost for good.
  useEffect(() => {
    const due = [...loaded].flatMap(([version, entry]) => (entry.retryAt === undefined ? [] : [{ version, at: entry.retryAt }]));
    if (!online || due.length === 0) {
      return undefined;
    }
    const next = Math.min(...due.map((entry) => entry.at));
    const timer = setTimeout(
      () => {
        void load(opened.filter((version) => due.some((entry) => entry.version === version && entry.at <= next)));
      },
      Math.max(0, next - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [loaded, online, opened, load]);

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
      // A picture whose size cannot be read cannot be framed: not shown, as one that is not a JPEG; its reading still matches its lines.
      if (image !== undefined && size === undefined) {
        return { kept: reading === undefined ? {} : { reading }, missing: { problem: 'unreadable', absence: 'lasting' } };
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
      const missingSince = captureMissingSince(key, now);
      const absence = captureAbsence('notFound', { missingSince, now });
      const retry = absence === 'passing' ? { retryAt: Math.min(now + RETRY_MS, missingSince + PASSING_ABSENCE_MS) } : {};
      return { kept, ...url, missing: { problem: 'notFound', absence }, ...retry };
    }
  }
}
