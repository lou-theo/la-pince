import { type GroupResponse, groupResponseSchema, PREVIEW_HEIGHT, PREVIEW_WIDTH } from '@la-pince/core';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { type PreviewContent, previewContent, previewSource } from '../model/preview.ts';
import { createApiClient } from '../sync/client.ts';
import { fakeServer } from '../testing/fake-server.ts';
import { syntheticPng } from '../testing/photo.ts';
import { useGroupPreview } from './useGroupPreview.ts';

const token = 'demo-token-of-the-preview-tests-0123456789';
const group = groupResponseSchema.parse({ title: 'Ski à Morzine', icon: '🏡', members: [{ id: 'm1', name: 'Alice' }], photos: true });
const picture = () => Promise.resolve(new Blob([syntheticPng(PREVIEW_WIDTH, PREVIEW_HEIGHT)], { type: 'image/png' }));

function setUp(served: GroupResponse = group, draw: (content: PreviewContent) => Promise<Blob | undefined> = vi.fn(picture), fresh = true) {
  const server = fakeServer({ token, group: served });
  const apply = vi.fn<(group: GroupResponse) => void>();
  const client = createApiClient(server.fetch);
  const hook = renderHook(
    (props: { group: GroupResponse; fresh: boolean }) => {
      useGroupPreview({ token, ...props, client, apply, draw });
    },
    {
      initialProps: { group: served, fresh },
    },
  );
  return { server, apply, draw, hook };
}

describe('useGroupPreview', () => {
  it('draws the picture of a group without one and shows the group answered, which names it', async () => {
    const { server, apply, draw } = setUp();
    await waitFor(() => {
      expect(apply).toHaveBeenCalledOnce();
    });
    expect(draw).toHaveBeenCalledWith({ title: 'Ski à Morzine', emoji: { text: '🏡' } });
    expect(apply.mock.calls[0]?.[0].preview).toMatchObject(await previewSource(previewContent('Ski à Morzine', group.icon, [], () => '')));
    expect(server.calls.filter((url) => url.includes('/preview'))).toHaveLength(1);
  });

  it('leaves alone a picture of the same content, and draws again one of another title', async () => {
    const { server, apply, hook } = setUp();
    await waitFor(() => {
      expect(apply).toHaveBeenCalledOnce();
    });
    const answered = server.group();
    hook.rerender({ group: answered, fresh: true });
    hook.rerender({ group: { ...answered, title: 'Ski à Morzine 2' }, fresh: true });
    await waitFor(() => {
      expect(apply).toHaveBeenCalledTimes(2);
    });
    expect(server.calls.filter((url) => url.includes('/preview'))).toHaveLength(2);
  });

  it('draws nothing at an opening that reads a picture of the same content', async () => {
    const first = setUp();
    await waitFor(() => {
      expect(first.apply).toHaveBeenCalledOnce();
    });
    const reopened = setUp(first.server.group());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reopened.draw).not.toHaveBeenCalled();
  });

  it('draws again a content shown again after another, without leaving the screen', async () => {
    const { server, apply, draw, hook } = setUp();
    await waitFor(() => {
      expect(apply).toHaveBeenCalledOnce();
    });
    const original = server.group();
    hook.rerender({ group: { ...original, title: 'Ski à Morzine 2' }, fresh: true });
    await waitFor(() => {
      expect(apply).toHaveBeenCalledTimes(2);
    });
    // Renamed back: the server keeps the picture of the other title.
    hook.rerender({ group: { ...server.group(), title: original.title }, fresh: true });
    await waitFor(() => {
      expect(apply).toHaveBeenCalledTimes(3);
    });
    expect(draw).toHaveBeenLastCalledWith({ title: original.title, emoji: { text: '🏡' } });
  });

  it('draws nothing from the copy shown before a read, nor on an instance without photos', async () => {
    const draw = vi.fn(picture);
    setUp(group, draw, false);
    setUp({ ...group, photos: undefined }, draw);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(draw).not.toHaveBeenCalled();
  });

  it('tries a content once per opening, when drawing or sending fails', async () => {
    const draw = vi.fn(() => Promise.resolve(undefined));
    const { hook, apply } = setUp(group, draw);
    await waitFor(() => {
      expect(draw).toHaveBeenCalledOnce();
    });
    hook.rerender({ group: { ...group }, fresh: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(draw).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
  });
});
