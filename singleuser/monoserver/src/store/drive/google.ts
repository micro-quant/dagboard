// Google Drive's API, v3, with the `drive.file` scope, which lets the app see only
// the files it made, and those the user opens with it through Google's Picker. The app's files go
// in a "dagboard.ai" folder in My Drive, which the user sees and can back up. A file of
// up to 5 MB goes up in one request, as Google's simple uploads take it, and a larger one in a
// resumable upload's two. Removing an item moves it to the bin. Google's own documents, such as
// Docs and Sheets, have no bytes the API gives, so they can't be read.
//
// A folder may hold two items of the same name in Google Drive: a lookup by name takes the one
// changed last (folder.ts).

import { Code, RpcError } from '@microquant/contracts/rpc';
import { APP_FOLDER, DriveClient, DriveError, type DriveApi, type DriveFailure, type DriveItem, type DriveSession, type Fetch } from './api.ts';

/** Where Google Drive's API answers. */
export interface GoogleRoots {
  api: string;
  upload: string;
}

const GOOGLE_ROOTS: GoogleRoots = {
  api: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
};

/** The type of Google Drive's folders. */
const FOLDER_TYPE = 'application/vnd.google-apps.folder';

/** The largest file that goes up in one request: larger ones take a resumable upload. */
const SIMPLE_UPLOAD = 5 * 1024 * 1024;

const FIELDS = 'id,name,mimeType,modifiedTime,size,trashed,ownedByMe,capabilities(canAddChildren,canEdit)';

// A file as Google Drive's API answers with it
interface GoogleFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  trashed?: boolean;
  /** Whether the user owns it: not one shared with them, nor one in a shared drive. */
  ownedByMe?: boolean;
  /** What the user may do with it: add to a folder, and change a file. */
  capabilities?: { canAddChildren?: boolean; canEdit?: boolean };
}

// Google's reasons that a request was refused for the user's or the app's rate, or a full drive
const RATE_REASONS = ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'sharingRateLimitExceeded'];

export class GoogleDrive implements DriveApi {
  readonly provider = 'google-drive' as const;
  private readonly client: DriveClient;
  private readonly roots: GoogleRoots;

  constructor(session: DriveSession, { fetch = (url, init) => globalThis.fetch(url, init), roots = GOOGLE_ROOTS }: { fetch?: Fetch; roots?: GoogleRoots } = {}) {
    this.client = new DriveClient(this.provider, session, fetch, explain, (status, failure, what) => this.classify(status, failure, what));
    this.roots = roots;
  }

  async appFolder(): Promise<DriveItem> {
    const query = `name = '${escape(APP_FOLDER)}' and mimeType = '${FOLDER_TYPE}' and 'root' in parents and trashed = false`;
    const { files } = await this.client.json<{ files: GoogleFile[] }>(
      `${this.roots.api}/files?${new URLSearchParams({ q: query, orderBy: 'createdTime', pageSize: '1', fields: `files(${FIELDS})` })}`,
      {}, `the ${APP_FOLDER} folder`,
    );
    if (files.length > 0) {
      return itemOf(files[0]);
    }
    return this.create({ name: APP_FOLDER, mimeType: FOLDER_TYPE, parents: ['root'] });
  }

  async item(id: string): Promise<DriveItem> {
    const file = await this.client.json<GoogleFile>(`${this.roots.api}/files/${encodeURIComponent(id)}?${new URLSearchParams({ fields: FIELDS })}`, {}, 'the item');
    if (file.trashed) {
      throw new RpcError(Code.NOT_FOUND, `${JSON.stringify(file.name)} is in the bin of ${this.client.name}`);
    }
    return itemOf(file);
  }

  async children(folder: DriveItem): Promise<DriveItem[]> {
    const items: DriveItem[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${escape(folder.id)}' in parents and trashed = false`, pageSize: '1000', fields: `nextPageToken,files(${FIELDS})`,
        ...(pageToken !== undefined && { pageToken }),
      });
      const page = await this.client.json<{ files: GoogleFile[]; nextPageToken?: string }>(`${this.roots.api}/files?${params}`, {}, `the folder ${JSON.stringify(folder.name)}`);
      items.push(...page.files.map(itemOf));
      pageToken = page.nextPageToken;
    } while (pageToken !== undefined);
    return items;
  }

  async read(file: DriveItem): Promise<Uint8Array> {
    if (!file.readable) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${JSON.stringify(file.name)} is one of Google's own documents, which the app can't read`);
    }
    const response = await this.client.call(`${this.roots.api}/files/${encodeURIComponent(file.id)}?alt=media`, {}, JSON.stringify(file.name));
    return new Uint8Array(await response.arrayBuffer());
  }

  async write(folder: DriveItem, name: string, bytes: Uint8Array, file?: DriveItem): Promise<DriveItem> {
    const what = JSON.stringify(name);
    const target = file === undefined ? `${this.roots.upload}/files` : `${this.roots.upload}/files/${encodeURIComponent(file.id)}`;
    const method = file === undefined ? 'POST' : 'PATCH';
    // A new file's name and folder, which an update keeps
    const metadata = file === undefined ? { name, parents: [folder.id] } : {};
    if (bytes.length <= SIMPLE_UPLOAD) {
      const boundary = `mq${crypto.randomUUID().replace(/-/g, '')}`;
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
        `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`, bytes as Uint8Array<ArrayBuffer>, `\r\n--${boundary}--\r\n`,
      ]);
      return itemOf(await this.client.json<GoogleFile>(
        `${target}?${new URLSearchParams({ uploadType: 'multipart', fields: FIELDS })}`,
        { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }, what,
      ));
    }
    const started = await this.client.call(`${target}?${new URLSearchParams({ uploadType: 'resumable', fields: FIELDS })}`, {
      method,
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(bytes.length) },
      body: JSON.stringify(metadata),
    }, what);
    const session = started.headers.get('Location');
    if (session === null) {
      throw new DriveError(Code.UNAVAILABLE, `${this.client.name} started no upload for ${what}`);
    }
    return itemOf(await this.client.json<GoogleFile>(session, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes as Uint8Array<ArrayBuffer> }, what));
  }

  async makeFolder(folder: DriveItem, name: string): Promise<DriveItem> {
    return this.create({ name, mimeType: FOLDER_TYPE, parents: [folder.id] });
  }

  async remove(item: DriveItem): Promise<void> {
    await this.client.call(`${this.roots.api}/files/${encodeURIComponent(item.id)}?fields=id`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ trashed: true }),
    }, JSON.stringify(item.name));
  }

  private async create(metadata: { name: string; mimeType: string; parents: string[] }): Promise<DriveItem> {
    return itemOf(await this.client.json<GoogleFile>(`${this.roots.api}/files?${new URLSearchParams({ fields: FIELDS })}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(metadata),
    }, `the folder ${JSON.stringify(metadata.name)}`));
  }

  // Google answers 403 for its rate limits and a full drive too
  private classify(status: number, { reason }: DriveFailure, what: string): RpcError | undefined {
    if (status === 403 && reason !== undefined && RATE_REASONS.includes(reason)) {
      return new DriveError(Code.RESOURCE_EXHAUSTED, `${this.client.name} takes no more requests from the app for now`);
    }
    if (status === 403 && reason === 'storageQuotaExceeded') {
      return this.client.full();
    }
    if (status === 403 && reason === 'fileNotDownloadable') {
      return new RpcError(Code.FAILED_PRECONDITION, `${what} is one of Google's own documents, which the app can't read`);
    }
    return undefined;
  }
}

function itemOf(file: GoogleFile): DriveItem {
  const folder = file.mimeType === FOLDER_TYPE;
  return {
    id: file.id, name: file.name, kind: folder ? 'folder' : 'file', modified: file.modifiedTime ? Date.parse(file.modifiedTime) : 0,
    size: folder ? 0 : Number(file.size ?? 0), readable: folder || !file.mimeType.startsWith('application/vnd.google-apps.'),
    ...((folder ? file.capabilities?.canAddChildren : file.capabilities?.canEdit) === false && { readOnly: true }),
    ...(file.ownedByMe === false && { shared: true }),
  };
}

// Google's error answer: { error: { code, message, errors: [{ reason, message }] } }
function explain(body: unknown): DriveFailure {
  const error = (body as { error?: { message?: string; errors?: { reason?: string }[] } } | undefined)?.error;
  return { reason: error?.errors?.[0]?.reason, message: error?.message };
}

// A string in a query's quotes
const escape = (value: string): string => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
