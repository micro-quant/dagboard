// Two private repos on github.com as git sources, one in the user's own account and one in an
// organization's, each read with a fine-grained token that reaches its owner's repos alone, as
// GitHub's fine-grained tokens do: the host's token, remembered on this device, reads the user's,
// and the organization's has a token of its own, pasted as it's added. Each row says which token
// it uses, the fake GitHub sees each repo asked for with its own token alone, and neither token
// shows on the page. Forgotten, the organization's token gives way to the host's, which GitHub
// refuses for that repo, and a token of its own, given again from the row, reads its update.
import type { IncomingMessage } from 'node:http';
import type { Locator, Page } from '@playwright/test';
import { pyprojectText } from '@microquant/contracts/repo-layout';
import { commitOf, fakeGitHub, type FakeRepo } from '@microquant/monoserver/github-fakes';
import { expect, GIT_HOSTS, test, type FakeAnswer } from './fixtures.ts';
import { chooseSourcePlace, opened, openSourceRow } from './helpers.ts';

/** The fine-grained tokens that reach ada's repos, and the acme organization's. */
const ADA_TOKEN = 'e2e-fine-grained-token-of-ada-0123456789';
const ACME_TOKEN = 'e2e-fine-grained-token-of-acme-0123456789';
const ADA = 'github.com/ada/rates';
const ACME = 'github.com/acme/prices';

const encoded = (text: string) => new TextEncoder().encode(text);
// A repo of one library with one brick, whose code says `factor`
const libraryFiles = (library: string, factor: number) =>
  new Map([
    ['pyproject.toml', encoded(pyprojectText(library))],
    [`${library}/fx.py`, encoded(`def handle(x: float) -> float:\n    """Multiplies x by ${factor}."""\n    return x * ${factor}\n`)],
  ]);

const REPOS: Record<string, FakeRepo> = {
  'ada/rates': { commits: { [commitOf('ada/rates 1')]: { files: libraryFiles('rates', 2) } }, tags: {}, token: ADA_TOKEN },
  'acme/prices': { commits: { [commitOf('acme/prices 1')]: { files: libraryFiles('prices', 2), message: 'Double' } }, tags: {}, token: ACME_TOKEN },
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'accept, authorization, content-type',
  'access-control-allow-methods': 'GET',
};

/** The fake GitHub at GitHub's own API and raw files, and the requests it answered, with the token each sent. */
function github() {
  const fake = fakeGitHub(REPOS, { githubApi: GIT_HOSTS[0], githubRaw: GIT_HOSTS[1], gitlabApi: 'https://gitlab.com/api/v4' });
  const answer = async (url: URL, request: IncomingMessage): Promise<FakeAnswer> => {
    if (request.method === 'OPTIONS') {
      return { status: 204, headers: CORS, body: '' };
    }
    const { authorization, accept } = request.headers;
    const response = await fake.fetch(url.href, {
      method: request.method ?? 'GET',
      headers: { ...(authorization !== undefined && { Authorization: authorization }), ...(accept !== undefined && { Accept: accept }) },
    });
    return {
      status: response.status,
      headers: { ...CORS, 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' },
      body: Buffer.from(await response.arrayBuffer()),
    };
  };
  return { answer, asked: fake.asked };
}

/** Opens Settings' Sources from the sidebar's gear. */
async function openSources(page: Page): Promise<void> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
}

/** Adds a repo on GitHub from Settings' Sources, as a private one with `token` of its own where it's given. */
async function addRepo(page: Page, url: string, token?: string): Promise<Locator> {
  await page.getByTestId('add-workspace-source').click();
  const adding = await opened(page.getByRole('dialog', { name: 'Add a source' }));
  await chooseSourcePlace(page, 'GitHub');
  await adding.getByTestId('source-repo').fill(url);
  if (token !== undefined) {
    await adding.getByTestId('source-private').check();
    await adding.getByTestId('host-token').fill(token);
  }
  await adding.getByTestId('source-add').click();
  await expect(adding).toHaveCount(0);
  const row = page.locator(`[data-testid="workspace-source"][data-source="${url.replace('https://', '').toLowerCase()}"]`);
  await expect(row).toBeVisible();
  return row;
}

test("two private GitHub repos, the user's own and an organization's, each read with a fine-grained token of its own, and the organization's own token forgotten gives way to the host's", async ({ newContext, fakeHosts }) => {
  const fake = github();
  const context = await newContext(await fakeHosts(GIT_HOSTS, (url, request) => fake.answer(url, request)));
  // The host's token, which the user gave before and kept on this device
  await context.addInitScript((token) => {
    try {
      if (localStorage.getItem('microquant.git.github.com.token') === null) {
        localStorage.setItem('microquant.git.github.com.token', token);
      }
    } catch {
      // A sandboxed frame, such as a widget's, has no storage of the app's
    }
  }, ADA_TOKEN);
  const page = await context.newPage();
  await page.goto('/dagboards');
  await openSources(page);

  const ada = await addRepo(page, `https://${ADA}`);
  const acme = await addRepo(page, `https://${ACME}`, ACME_TOKEN);

  // Each row says which token it reads with, and neither waits for one
  await openSourceRow(ada);
  await expect(ada.getByTestId('repo-token-used')).toHaveText('Uses your GitHub token.');
  await expect(ada.getByTestId('repo-token-offer')).toHaveText('Use a different token for this source');
  await openSourceRow(acme);
  await expect(acme.getByTestId('repo-token-used')).toHaveText('Uses a token of its own.');
  await expect(acme.getByTestId('host-token')).toHaveValue('');
  for (const row of [ada, acme]) {
    await expect(row.getByTestId('source-attention')).toHaveCount(0);
  }

  // GitHub saw each repo asked for with its own owner's token alone, and the page shows neither
  const sent = (repo: string) => [...new Set(fake.asked.filter(({ url, token }) => token !== undefined && url.toLowerCase().includes(`/${repo}/`)).map(({ token }) => token))];
  expect(sent('ada/rates')).toEqual([ADA_TOKEN]);
  expect(sent('acme/prices')).toEqual([ACME_TOKEN]);
  for (const token of [ADA_TOKEN, ACME_TOKEN]) {
    await expect(page.locator('body')).not.toContainText(token);
  }

  // Forgotten, the organization's own token gives way to the host's, which reads ada's repos alone
  await acme.getByRole('button', { name: 'Forget token', exact: true }).click();
  await expect(acme.getByTestId('repo-token-used')).toHaveText('Uses your GitHub token.');
  // The sources, listed again with the host's token, say GitHub refused it for this repo. The row
  // then asks for a token above its buttons, which moves Check for updates down: a click before
  // that could land on the row's new field instead
  await expect(acme.getByTestId('source-token-refused')).toHaveText('GitHub refused your token: it may be wrong or expired. Paste a new one, then choose Replace token.');
  REPOS['acme/prices']!.commits[commitOf('acme/prices 2')] = { files: libraryFiles('prices', 3), message: 'Triple', parent: commitOf('acme/prices 1') };
  const before = fake.asked.length;
  await acme.getByTestId('source-check-updates').click();
  const checking = page.getByRole('dialog', { name: 'Check acme/prices for updates' });
  await expect(checking).toContainText("Couldn't read acme/prices");
  await expect.poll(() => fake.asked.slice(before).some(({ url, token }) => url.toLowerCase().includes('/acme/prices') && token === ADA_TOKEN)).toBe(true);
  expect(fake.asked.slice(before).some(({ token }) => token === ACME_TOKEN)).toBe(false);
  // The check, which GitHub refused, closes, back to Settings' Sources. The row stays open where
  // Settings was still fading out as the check opened, and is closed where Settings mounts afresh
  await page.keyboard.press('Escape');
  await expect(checking).toHaveCount(0);
  await opened(acme);
  if ((await acme.getByTestId('source-toggle').getAttribute('aria-expanded')) !== 'true') {
    await openSourceRow(acme);
  }

  // A token of its own again, from the row, reads its update
  await acme.getByTestId('repo-token-offer').click();
  await acme.getByTestId('repo-own-token').getByTestId('host-token').fill(ACME_TOKEN);
  await acme.getByTestId('repo-token-use').click();
  await expect(acme.getByTestId('repo-token-used')).toHaveText('Uses a token of its own.');
  await acme.getByTestId('source-check-updates').click();
  const review = page.getByRole('dialog', { name: /^Review and trust/ });
  await expect(review.getByTestId('trust-file')).toHaveText(['prices/fx.pychanged']);
});
