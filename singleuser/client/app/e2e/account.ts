// The fake account that the browser tests' release offers, since global-setup.ts builds it
// with APP_ACCOUNT=fake: Firebase Auth, as its emulator's protocol answers the lazy sign-in module
// (src/account/firebase.ts), and the account service, both on the release's own origin, where the
// app calls them, so the page's and the monoserver's requests reach them and the CSP names no other
// host. A browser offers the account only once its context asks for it (FakeAccount.offer), so the
// other tests see a build with no sign-in.
// - Firebase Auth signs in by email and password, the accounts' emails verified, with ID tokens
//   that are unsigned JWTs, as the emulator's are, for an hour, and renews them with the refresh
//   token it gave. It takes a request for a password-reset email, for any email, as Firebase's
//   email enumeration protection does, and lists it.
// - The account service answers /v1/me, the archive, as a zip with no files, each subscriber's
//   storage routes over the monoserver's fake of them (@microquant/monoserver/account-fakes), on
//   the Free plan, which keeps nothing there, until a test subscribes them to Plus's 1 GiB
//   and any number of dagboards, and the managed AI's credits, Pro's with 100 left, for a
//   token Firebase issued and that hasn't expired.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BrowserContext } from '@playwright/test';
import { ACCOUNT_ARCHIVE } from '@microquant/contracts/account-storage';
import { MANAGED_CREDITS_PATH } from '@microquant/contracts/managed-ai';
import { FAKE_CREDITS } from '@microquant/contracts/managed-ai-testing';
import { FakeAccountStorage } from '@microquant/monoserver/account-fakes';
import { FAKE_ACCOUNT, FIREBASE_AUTH_ORIGINS } from '../vite/account.ts';

/** Where a test asks a browser for the fake account: src/account/config.ts's FAKE_ACCOUNT_KEY. */
const FAKE_ACCOUNT_KEY = 'dagboard.fake-account';

/** A zip with no files: its end of central directory record alone. */
const EMPTY_ZIP = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);
/** How long an ID token lasts, in seconds, as Firebase's do. */
const TOKEN_LASTS_S = 3600;
// The emulator's paths, under the app's origin: each of Firebase Auth's hosts, then its own path
const [IDENTITY, SECURE_TOKEN] = FIREBASE_AUTH_ORIGINS.map((origin) => `/${new URL(origin).host}/v1/`);

const base64url = (text: string): string => Buffer.from(text).toString('base64url');

interface User {
  uid: string;
  email: string;
  password: string;
}

/** Firebase Auth and the account service, on the app's origin at `base`, as the release server answers them. */
export class FakeAccount {
  /** Each subscriber's storage, by their uid. */
  readonly storage = new Map<string, FakeAccountStorage>();
  /** The requests the fakes answered, as `METHOD path`. */
  readonly requests: string[] = [];
  /** The emails a password-reset email was asked for, in order. */
  readonly resets: string[] = [];
  private readonly base: string;
  private readonly users = new Map<string, User>();
  // The ID tokens issued, with their subscriber and when they expire, in seconds
  private readonly tokens = new Map<string, { user: User; exp: number }>();
  private readonly refreshes = new Map<string, User>();

  constructor(base: string) {
    this.base = base;
  }

  /** An account that signs in with `email` and `password`, its email verified. */
  user(email: string, password: string): User {
    const user = { uid: randomUUID().replaceAll('-', '').slice(0, 28), email, password };
    this.users.set(email, user);
    return user;
  }

  /** The storage of the subscriber with `email`, as their plan has it, made on first use: Free's, with none. */
  storageOf(email: string): FakeAccountStorage {
    const { uid } = this.users.get(email)!;
    let storage = this.storage.get(uid);
    if (storage === undefined) {
      storage = new FakeAccountStorage();
      storage.allowedBytes = 0;
      storage.maxDagboards = 0;
      this.storage.set(uid, storage);
    }
    return storage;
  }

  /** Subscribes `email` to Plus: its 1 GiB of storage in the paid side's plans table, and any number of dagboards. */
  subscribe(email: string): void {
    const storage = this.storageOf(email);
    storage.plan = 'plus';
    storage.allowedBytes = 1_073_741_824;
    storage.maxDagboards = null;
  }

  /** Offers the account in `context`'s pages, from their first script. */
  async offer(context: BrowserContext): Promise<void> {
    await context.addInitScript((key) => {
      try {
        localStorage.setItem(key, '1');
      } catch {
        // A sandboxed frame, such as a sample's, has no localStorage
      }
    }, FAKE_ACCOUNT_KEY);
  }

  /** Answers a request to Firebase Auth or the account service, and resolves with whether it was one. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', this.base);
    if (!url.pathname.startsWith(IDENTITY) && !url.pathname.startsWith(SECURE_TOKEN) && !url.pathname.startsWith('/v1/')) {
      return false;
    }
    this.requests.push(`${req.method} ${url.pathname}`);
    const body = await new Promise<Buffer>((done, failed) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => done(Buffer.concat(chunks))).on('error', failed);
    });
    let answer: Response;
    if (url.pathname.startsWith(IDENTITY) || url.pathname.startsWith(SECURE_TOKEN)) {
      answer = url.searchParams.get('key') === FAKE_ACCOUNT.apiKey ? this.auth(url.pathname, body) : failure(400, 'API key not valid');
    } else {
      answer = await this.service(req, url, body);
    }
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
    return true;
  }

  // Firebase Auth's emulator: sign-in by password, the account's details, the token's renewal and the password-reset email
  private auth(path: string, body: Buffer): Response {
    if (path === `${IDENTITY}accounts:sendOobCode`) {
      const { requestType, email } = JSON.parse(body.toString()) as { requestType?: string; email?: string };
      if (requestType !== 'PASSWORD_RESET' || email === undefined) {
        return failure(400, `The fake doesn't send ${requestType ?? 'that'}`);
      }
      this.resets.push(email);
      return Response.json({ kind: 'identitytoolkit#GetOobConfirmationCodeResponse', email });
    }
    if (path === `${IDENTITY}accounts:signInWithPassword`) {
      const { email, password } = JSON.parse(body.toString()) as { email?: string; password?: string };
      const user = email === undefined ? undefined : this.users.get(email);
      if (user === undefined || user.password !== password) {
        return failure(400, 'INVALID_LOGIN_CREDENTIALS');
      }
      const { idToken, refreshToken } = this.issue(user);
      return Response.json({
        kind: 'identitytoolkit#VerifyPasswordResponse', localId: user.uid, email: user.email, displayName: '', idToken, registered: true, refreshToken,
        expiresIn: String(TOKEN_LASTS_S),
      });
    }
    if (path === `${IDENTITY}accounts:lookup`) {
      const { idToken } = JSON.parse(body.toString()) as { idToken?: string };
      const user = this.subscriber(idToken);
      if (user === undefined) {
        return failure(400, 'INVALID_ID_TOKEN');
      }
      const now = String(Date.now());
      return Response.json({
        kind: 'identitytoolkit#GetAccountInfoResponse',
        users: [{
          localId: user.uid, email: user.email, emailVerified: true, providerUserInfo: [{ providerId: 'password', email: user.email, federatedId: user.email, rawId: user.email }],
          lastLoginAt: now, createdAt: now, lastRefreshAt: new Date().toISOString(),
        }],
      });
    }
    if (path === `${SECURE_TOKEN}token`) {
      const fields = new URLSearchParams(body.toString());
      const user = this.refreshes.get(fields.get('refresh_token') ?? '');
      if (fields.get('grant_type') !== 'refresh_token' || user === undefined) {
        return failure(400, 'INVALID_REFRESH_TOKEN');
      }
      const { idToken, refreshToken } = this.issue(user);
      return Response.json({
        access_token: idToken, expires_in: String(TOKEN_LASTS_S), token_type: 'Bearer', refresh_token: refreshToken, id_token: idToken, user_id: user.uid,
        project_id: FAKE_ACCOUNT.projectId,
      });
    }
    return failure(400, `The fake doesn't answer ${path}`);
  }

  // The account service: who the subscriber is, and their storage
  private async service(req: IncomingMessage, url: URL, body: Buffer): Promise<Response> {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const user = this.subscriber(token);
    if (user === undefined) {
      return Response.json({ error: 'Sign in first: this needs a Firebase ID token' }, { status: 401 });
    }
    if (url.pathname === '/v1/me' && req.method === 'GET') {
      return Response.json({ subject: `user:${user.email}` });
    }
    if (url.pathname === MANAGED_CREDITS_PATH && req.method === 'GET') {
      return Response.json({ credits: FAKE_CREDITS });
    }
    if (url.pathname === ACCOUNT_ARCHIVE && req.method === 'GET') {
      return new Response(EMPTY_ZIP, { headers: { 'Content-Type': 'application/zip' } });
    }
    if (url.pathname.startsWith('/v1/storage/')) {
      const storage = this.storageOf(user.email);
      storage.token = token;
      const headers = new Headers({ Authorization: `Bearer ${token}` });
      if (typeof req.headers['content-type'] === 'string') {
        headers.set('Content-Type', req.headers['content-type']);
      }
      const withBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE';
      return storage.handle(new Request(url, { method: req.method, headers, ...(withBody && { body: new Uint8Array(body) }) }));
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  }

  // A new ID token for `user`, for an hour, and a refresh token that renews it
  private issue(user: User): { idToken: string; refreshToken: string } {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + TOKEN_LASTS_S;
    const idToken = [
      base64url(JSON.stringify({ alg: 'none', typ: 'JWT' })),
      base64url(JSON.stringify({
        iss: `https://securetoken.google.com/${FAKE_ACCOUNT.projectId}`, aud: FAKE_ACCOUNT.projectId, auth_time: iat, user_id: user.uid, sub: user.uid, iat, exp,
        email: user.email, email_verified: true, firebase: { identities: { email: [user.email] }, sign_in_provider: 'password' },
      })),
      '',
    ].join('.');
    this.tokens.set(idToken, { user, exp });
    const refreshToken = randomUUID();
    this.refreshes.set(refreshToken, user);
    return { idToken, refreshToken };
  }

  // The subscriber whose unexpired token this is
  private subscriber(token: string | undefined): User | undefined {
    const issued = token === undefined ? undefined : this.tokens.get(token);
    return issued !== undefined && issued.exp > Date.now() / 1000 ? issued.user : undefined;
  }
}

// Firebase's error answer, whose message the SDK maps to its codes
const failure = (code: number, message: string): Response => Response.json({ error: { code, message, errors: [{ message, reason: 'invalid' }] } }, { status: code });
