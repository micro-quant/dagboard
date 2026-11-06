// @vitest-environment jsdom
// The pages of the default sources' libraries' bricks, in a build with default sources: a
// built-in brick's earlier pages, /microquant/<library>/bricks/<module.path> and
// /functions/<library>/<module.path>, redirect to /<library>/bricks/<module.path>, with their
// query, where the build's default sources hold the library, and stay where they are for any other.
import { describe, expect, it, vi } from 'vitest';
import { APP_SCOPE } from '../src/scope.ts';
import { closeApp, eventually, openApp } from './app.tsx';

// A build whose default sources hold brickutils, which the app's scope reads as it loads
vi.mock('../src/default-sources.ts', () => ({ defaultLibraries: () => ['brickutils'], defaultSourcePins: () => undefined }));

describe("a default source's library's brick", () => {
  it('is named short in the scope', () => {
    expect(APP_SCOPE.shortLibraries).toEqual(['brickutils']);
  });

  it("has its built-in's earlier pages redirect to its own, with their query, and another library's stay", async () => {
    for (const [earlier, page] of [
      ['/microquant/brickutils/bricks/txt.uppercase?loadData=x', '/brickutils/bricks/txt.uppercase?loadData=x'],
      ['/functions/brickutils/txt.uppercase', '/brickutils/bricks/txt.uppercase'],
      ['/functions/_root.lib/brickutils/txt.uppercase', '/brickutils/bricks/txt.uppercase'],
      ['/functions/examples/math.sqrt', '/microquant/examples/bricks/math.sqrt'],
      ['/microquant/examples/bricks/math.sqrt', '/microquant/examples/bricks/math.sqrt'],
    ] as const) {
      const { router } = await openApp(earlier);
      await eventually(() => expect(router.state.location.href).toBe(page));
      closeApp();
    }
  });
});
