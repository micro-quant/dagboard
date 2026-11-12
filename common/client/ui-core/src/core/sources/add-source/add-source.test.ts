// Add a source's rules: how a place names its source, the requests the form and the preview add,
// what the dialog says with no place to add from, and what a failed add says.
import { Code } from '@microquant/api-core';
import {
  NOT_A_WORKSPACE,
  SOURCES_ERROR_DOMAIN,
  type SourcePreview,
} from '@microquant/contracts/sources';
import { describe, expect, it } from 'vitest';

import {
  acceptedRequest,
  askedRequest,
  failureOf,
  noPlacesText,
  showsPreview,
  sourceNaming,
} from './add-source.ts';

const preview = (overrides: Partial<SourcePreview> = {}): SourcePreview => ({
  title: 'Rates',
  library: 'rates',
  access: 'read-write',
  differences: [],
  blocked: false,
  ...overrides,
});

// A backend's refusal, as the API's JSON error body, with an ErrorInfo where a reason is given
const refusal = (message: string, reason?: string) =>
  new Response(
    JSON.stringify({
      code: Code.FAILED_PRECONDITION,
      message,
      details: reason
        ? [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason,
              domain: SOURCES_ERROR_DOMAIN,
            },
          ]
        : [],
    }),
    { status: 400 }
  );

describe('adding a source', () => {
  it('asks no name of a repo, which its URI names', () => {
    expect(sourceNaming('git', 'rates')).toEqual({
      published: true,
      named: false,
      nameError: undefined,
    });
  });

  it("takes a local source's name as typed, and says what's wrong with one it can't take", () => {
    expect(sourceNaming('folder', '  ')).toMatchObject({
      published: false,
      named: false,
      nameError: undefined,
    });
    expect(sourceNaming('cloud', ' rates ')).toMatchObject({
      named: true,
      nameError: undefined,
    });
    expect(sourceNaming('folder', 'Rates!').nameError).toBe(
      'Use lower-case letters, digits and -, starting with a letter or digit.'
    );
  });

  it('adds the name and title typed, trimmed, and leaves out those left empty', () => {
    const request = { kind: 'git' as const, repo: 'https://github.com/a/b' };
    expect(
      askedRequest(request, { named: false, name: 'x', title: '  ' })
    ).toEqual(request);
    expect(
      askedRequest(
        {
          kind: 'cloud',
          drive: { drive: 'google-drive', id: '1', name: 'Rates' },
        },
        { named: true, name: ' rates ', title: ' FX rates ' }
      )
    ).toEqual({
      kind: 'cloud',
      drive: { drive: 'google-drive', id: '1', name: 'Rates' },
      name: 'rates',
      title: 'FX rates',
    });
  });

  it('accepts the differences of a source its preview showed only where they block it', () => {
    const asked = { kind: 'git' as const, repo: 'https://github.com/a/b' };
    expect(acceptedRequest(asked, preview())).toEqual(asked);
    expect(acceptedRequest(asked, preview({ blocked: true }))).toEqual({
      ...asked,
      acceptDifferences: true,
    });
  });

  it('adds the packages the user kept of its fixes, and none where they kept none', () => {
    const asked = { kind: 'git' as const, repo: 'https://github.com/a/b' };
    const fixes = [{ package: 'scipy', version: '>=1.14' }];
    expect(acceptedRequest(asked, preview({ fixes }), ['scipy'])).toEqual({
      ...asked,
      addPackages: ['scipy'],
    });
    expect(acceptedRequest(asked, preview({ fixes }), [])).toEqual(asked);
  });

  it('shows the preview where the environment differs or it offers packages, and else adds at once', () => {
    expect(showsPreview(undefined)).toBe(false);
    expect(showsPreview(preview())).toBe(false);
    expect(showsPreview(preview({ fixes: [] }))).toBe(false);
    expect(
      showsPreview(preview({ fixes: [{ package: 'scipy', version: '*' }] }))
    ).toBe(true);
    expect(
      showsPreview(
        preview({ differences: [{ kind: 'not-allowed', package: 'seaborn' }] })
      )
    ).toBe(true);
  });

  it('says why there is no place to add a source from', () => {
    expect(
      noPlacesText({ reading: true, kinds: [], canPickFolder: false })
    ).toBe('Reading the sources…');
    expect(
      noPlacesText({ reading: false, kinds: ['folder'], canPickFolder: false })
    ).toBe(
      "This browser can't pick folders. Use Chrome or Edge on a computer to add a source."
    );
    expect(
      noPlacesText({ reading: false, kinds: [], canPickFolder: true })
    ).toBe("Sources can't be added here yet.");
  });

  it("says a repo or a folder isn't a workspace in the user's language, and else gives the backend's message", async () => {
    const notWorkspace = () =>
      refusal("This isn't a dagboard workspace", NOT_A_WORKSPACE);
    expect((await failureOf(notWorkspace(), 'git'))[0]).toBe(
      "This repo isn't a dagboard workspace."
    );
    const folder = await failureOf(notWorkspace(), 'folder');
    expect(folder).toHaveLength(2);
    expect(folder[0]).toBe("This folder isn't a dagboard workspace.");
    expect(await failureOf(refusal('The repo is gone'), 'git')).toEqual([
      'The repo is gone',
    ]);
  });
});
