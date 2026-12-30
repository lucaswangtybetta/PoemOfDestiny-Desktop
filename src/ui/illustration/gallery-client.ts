import { useEffect, useState } from 'react';
import type { GalleryKey } from '../../core/art-gallery';
import type { ArtAsset, ArtScope } from '../../core/floor-art';
import type { AppRpcClient } from '../app-rpc';
import { artError, artRequest } from './client';

export interface ArtAccess { app: AppRpcClient; scope: ArtScope }
export const changedImages = 'reader:images-changed';

export function useLibraryImage({ app, scope: { cardId, chatSlot } }: ArtAccess, { id, group }: GalleryKey, thumb: boolean, enabled = true) {
  const [state, setState] = useState<{ id: string; asset?: ArtAsset; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void artRequest<ArtAsset>(app, { op: 'libraryAsset', cardId, chatSlot, id, group, thumb })
      .then(asset => { if (active) setState({ id, asset }); })
      .catch(e => { if (active) setState({ id, error: artError(e) }); });
    return () => { active = false; };
  }, [app, cardId, chatSlot, id, group, thumb, enabled]);
  return state?.id === id ? state : undefined;
}
