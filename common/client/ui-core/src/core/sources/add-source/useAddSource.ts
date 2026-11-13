// The state of Add a source's steps: the place picked, the source it names and what it does before
// that source is added, such as keeping a private repo's token, the title and name typed, and the
// preview shown where the source's environment differs from the workspace's, or it offers packages
// for the workspace's pyenv.json. Adding asks the backend for the preview first, and adds the
// source at once only where it shows nothing; else the user confirms it from the preview, as it
// is or with the workspace's update, and with the packages they keep. A local source whose
// library is still called workspace, as every workspace's is until it's named, waits for a name.
import { useRef, useState } from 'react';
import type { WorkspaceSources } from '@microquant/api-core';
import type {
  AddSourceRequest,
  SourcePreview,
} from '@microquant/contracts/sources';

import { useBackend } from '../../backend/BackendProvider.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { sourcePlaces, type LocatedRequest } from '../source-places.ts';
import { useSourceChanges, useWorkspaceSources } from '../workspace-sources.ts';
import {
  acceptedRequest,
  askedRequest,
  failureOf,
  showsPreview,
  sourceNaming,
  unnamedLibrary,
} from './add-source.ts';

/** The preview of the source asked for, where its environment differs from the workspace's. */
interface ShownPreview {
  request: AddSourceRequest;
  preview: SourcePreview;
}

export function useAddSource(sources: WorkspaceSources, close: () => void) {
  const { refresh } = useSourceChanges();
  const { sources: imports } = useBackend();
  const { data: listed } = useWorkspaceSources();
  const kinds = listed?.kinds ?? [];
  const places = sourcePlaces(sources, kinds, imports?.drives ?? []);
  const [picked, setPicked] = useState(places[0]?.value);
  const [request, setRequest] = useState<LocatedRequest>();
  // What the place does before the source is added
  const before = useRef<() => Promise<void>>(undefined);
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [failed, setFailed] = useState<string[]>();
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<ShownPreview>();
  // Whether the source's preview found its library still unnamed, so the source takes a name
  const [unnamed, setUnnamed] = useState(false);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);

  // The place picked, or none where the backend can add a source from none
  const place = places.find(({ value }) => value === picked) ?? places[0];
  const { published, named, nameError } = sourceNaming(
    place?.kind,
    name,
    unnamed
  );

  const choose = (
    located: LocatedRequest | undefined,
    first?: () => Promise<void>
  ) => {
    setRequest(located);
    before.current = first;
    setFailed(undefined);
    setShown(undefined);
    setUnnamed(false);
  };

  const pick = (value: string) => {
    setPicked(value);
    choose(undefined);
  };

  // Adds the source the user asked for, once its preview shows its environment as the
  // workspace's, or else shows how it differs
  const add = async () => {
    if (!request || nameError) return;
    setAdding(true);
    setFailed(undefined);
    try {
      await before.current?.();
      const asked = askedRequest(request, { named, name, title });
      const preview = await sources.preview?.(asked);
      // A local source whose library is still unnamed waits for a name
      if (!published && !named && unnamedLibrary(preview)) {
        setUnnamed(true);
        return;
      }
      if (preview && showsPreview(preview)) {
        setShown({ request: asked, preview });
        return;
      }
      await sources.add(asked);
      refresh();
      close();
    } catch (error) {
      setFailed(await failureOf(error, request.kind));
    } finally {
      setAdding(false);
    }
  };

  // Adds the source its preview showed, as it is, or with the workspace's update, which opens its
  // check, and with the packages the user kept of its fixes
  const confirm = async (update: boolean, addPackages: readonly string[] = []) => {
    if (!shown) return;
    const { request: asked, preview } = shown;
    setAdding(true);
    setFailed(undefined);
    try {
      await sources.add(acceptedRequest(asked, preview, addPackages));
      refresh();
      if (update && preview.update !== undefined) {
        setActiveOverlay({
          type: 'environmentUpdate',
          release: preview.update,
        });
      } else {
        close();
      }
    } catch (error) {
      setFailed(await failureOf(error, asked.kind));
    } finally {
      setAdding(false);
    }
  };

  return {
    listed,
    kinds,
    places,
    place,
    request,
    title,
    setTitle,
    name,
    setName,
    published,
    nameError,
    failed,
    adding,
    shown,
    back: () => setShown(undefined),
    choose,
    pick,
    add,
    confirm,
  };
}
