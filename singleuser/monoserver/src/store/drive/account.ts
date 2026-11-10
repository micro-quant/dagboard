// A subscriber's dagboard.ai account, as a drive: the account service's storage routes
// (@microquant/contracts/account-storage), called from the browser with the subscriber's Firebase
// ID token, which the window gives the monoserver as a drive's access token, and renews. The
// account's top folder, `root`, is the app's folder, which the workspaces' folders go in. Names
// compare as they are, case included, and a removal is at once, with no bin.
//
// A write that the subscriber's plan refuses, over its allowance, past its dagboards or with none,
// and a file too large, fail with the service's message as an RpcError, which skips that file, so
// a sync goes on bringing in what the other browsers wrote, which the service still gives.

import { STORAGE_ERRORS, STORAGE_ROOT, STORAGE_ROUTES, type StorageChildren, type StorageItem } from '@microquant/contracts/account-storage';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { ACCOUNT_DRIVE } from '@microquant/contracts/storage';
import { DriveClient, type DriveApi, type DriveFailure, type DriveItem, type DriveSession, type Fetch } from './api.ts';

export class AccountDrive implements DriveApi {
  readonly provider = ACCOUNT_DRIVE;
  private readonly client: DriveClient;
  private readonly service: string;

  /** The account service at `service`, its origin, such as https://api.dagboard.ai. */
  constructor(session: DriveSession, { service, fetch = (url, init) => globalThis.fetch(url, init) }: { service: string; fetch?: Fetch }) {
    this.client = new DriveClient(this.provider, session, fetch, explain, classify);
    this.service = service;
  }

  appFolder(): Promise<DriveItem> {
    return this.item(STORAGE_ROOT);
  }

  async item(id: string): Promise<DriveItem> {
    return itemOf(await this.client.json<StorageItem>(this.url(STORAGE_ROUTES.item, { id }), {}, 'the item'));
  }

  async children(folder: DriveItem): Promise<DriveItem[]> {
    const { items } = await this.client.json<StorageChildren>(this.url(STORAGE_ROUTES.children, { id: folder.id }), {}, `the folder ${JSON.stringify(folder.name)}`);
    return items.map(itemOf);
  }

  async read(file: DriveItem): Promise<Uint8Array> {
    const response = await this.client.call(this.url(STORAGE_ROUTES.content, { id: file.id }), {}, JSON.stringify(file.name));
    return new Uint8Array(await response.arrayBuffer());
  }

  async write(folder: DriveItem, name: string, bytes: Uint8Array, file?: DriveItem): Promise<DriveItem> {
    const url = this.url(STORAGE_ROUTES.content, file === undefined ? { folder: folder.id, name } : { id: file.id });
    return itemOf(await this.client.json<StorageItem>(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes as Uint8Array<ArrayBuffer>,
    }, JSON.stringify(name)));
  }

  async makeFolder(folder: DriveItem, name: string): Promise<DriveItem> {
    return itemOf(await this.client.json<StorageItem>(this.url(STORAGE_ROUTES.folder, {}), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: folder.id, name }),
    }, `the folder ${JSON.stringify(name)}`));
  }

  async remove(item: DriveItem): Promise<void> {
    await this.client.call(this.url(STORAGE_ROUTES.item, { id: item.id }), { method: 'DELETE' }, JSON.stringify(item.name));
  }

  private url(route: string, query: Record<string, string>): string {
    const url = new URL(route, this.service);
    url.search = new URLSearchParams(query).toString();
    return url.href;
  }
}

/**
 * The subscriber a Firebase ID token is for, by its user id, its `sub`, or undefined for a token
 * that isn't a JWT the monoserver can read. The account service checks the token: this only tells
 * one account from another on this browser.
 */
export function accountOfToken(token: string): string | undefined {
  let claims: unknown;
  try {
    claims = JSON.parse(atob((token.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/')));
  } catch {
    return undefined;
  }
  const sub = (typeof claims === 'object' && claims !== null ? claims : {}) as { sub?: unknown };
  return typeof sub.sub === 'string' && sub.sub !== '' ? sub.sub : undefined;
}

function itemOf(item: StorageItem): DriveItem {
  return { id: item.id, name: item.name, kind: item.kind, modified: Date.parse(item.modified) || 0, size: item.size, readable: true };
}

// The service's refusal: { error, code }
function explain(body: unknown): DriveFailure {
  const { error, code } = (body ?? {}) as { error?: unknown; code?: unknown };
  return { ...(typeof code === 'string' && { reason: code }), ...(typeof error === 'string' && { message: error }) };
}

// The plan's refusals of a write, and a file too large, with the service's message, which skip the file
function classify(status: number, { reason, message }: DriveFailure): RpcError | undefined {
  if (message === undefined) {
    return undefined;
  }
  if (status === 507 || (status === 403 && reason === STORAGE_ERRORS.notIncluded)) {
    return new RpcError(Code.RESOURCE_EXHAUSTED, message);
  }
  if (status === 413) {
    return new RpcError(Code.FAILED_PRECONDITION, message);
  }
  return undefined;
}
