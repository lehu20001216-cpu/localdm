import { useEffect, useState } from 'react';
import { type ImageSource } from 'expo-image';
import type { TabletApi } from '../data/api';
import { publicCoverRoute } from '../data/publicStoryCover';

type CoverRequest = Readonly<{ route: string | null | undefined; packageId?: string }>;
type CoverImage = Readonly<{ uri: string; tag: string | null }>;
type Rendered = {
  api: TabletApi;
  generation: number;
  scope: string;
  images: ReadonlyMap<string, CoverImage>;
};

const COVER_RECHECK_MS = 10000;

/** Decode only current visible stories, never persist the images or reuse one after a host/scene change. */
export function usePublicStoryCovers(
  api: TabletApi | null, generation: number, scope: string, requests: readonly CoverRequest[],
): ReadonlyMap<string, ImageSource> {
  const requestKey = JSON.stringify(requests.flatMap(({route, packageId}) => {
    const path = publicCoverRoute(route, generation, packageId);
    return path ? [{ path, packageId }] : [];
  }));
  const [rendered, setRendered] = useState<Rendered | null>(null);
  useEffect(() => {
    if (!api || requestKey === '[]') {
      setRendered(null);
      return;
    }
    const controller = new AbortController();
    const planned = JSON.parse(requestKey) as {path: string; packageId?: string}[];
    let current = new Map<string, CoverImage>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const update = async () => {
      // Current/nearby covers never start simultaneous decoding or take a background worker from the game.
      for (const {path, packageId} of planned) {
        const image = await api.publicStoryCover(path, generation, packageId, controller.signal, current.get(path));
        if (controller.signal.aborted) return;
        if (current.get(path) !== (image ?? undefined)) {
          current = new Map(current);
          if (image) current.set(path, image);
          else current.delete(path);
          setRendered({api, generation, scope, images: current});
        }
      }
      timer = setTimeout(() => { void update(); }, COVER_RECHECK_MS);
    };
    void update();
    return () => {
      controller.abort();
      if (timer !== null) clearTimeout(timer);
    };
  }, [api, generation, scope, requestKey]);
  // This guard happens on render, before cleanup; no frame from the previous host, book or session.
  if (!api || rendered?.api !== api || rendered.generation !== generation || rendered.scope !== scope) return new Map();
  return rendered.images;
}
