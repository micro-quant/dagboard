// OneDrive, through Microsoft Graph's API, v1.0, in the app's own folder, which
// Graph makes the first time as Apps/<the app's name> and which the scope
// `Files.ReadWrite.AppFolder` limits the app to. A file of up to 4 MB goes up in one request, and
// a larger one in an upload session, in pieces of 10 MB, which Graph's limits take. A file's bytes
// come from the download URL Graph sends the request on to, which needs no token. Removing an item
// moves it to the recycle bin. OneDrive compares names ignoring case.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { DriveClient, DriveError, type DriveApi, type DriveFailure, type DriveItem, type DriveSession, type Fetch } from './api.ts';

/** Where Graph's API answers for the user's drive. */
const GRAPH_DRIVE = 'https://graph.microsoft.com/v1.0/me/drive';

/** The largest file that goes up in one request: larger ones take an upload session. */
const SIMPLE_UPLOAD = 4 * 1024 * 1024;

/** The size of an upload session's pieces: a multiple of the 320 KiB Graph asks for. */
const UPLOAD_PIECE = 32 * 320 * 1024;

const SELECT = 'id,name,size,lastModifiedDateTime,folder,file,package';

// An item as Graph answers with it
interface GraphItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  folder?: object;
  file?: object;
  package?: object;
}

export class OneDrive implements DriveApi {
  readonly provider = 'onedrive' as const;
  private readonly client: DriveClient;
  private readonly root: string;

  constructor(session: DriveSession, { fetch = (url, init) => globalThis.fetch(url, init), root = GRAPH_DRIVE }: { fetch?: Fetch; root?: string } = {}) {
    this.client = new DriveClient(this.provider, session, fetch, explain, (status, failure) => this.classify(status, failure));
    this.root = root;
  }

  async appFolder(): Promise<DriveItem> {
    return itemOf(await this.client.json<GraphItem>(`${this.root}/special/approot?$select=${SELECT}`, {}, "the app's folder"));
  }

  async item(id: string): Promise<DriveItem> {
    return itemOf(await this.client.json<GraphItem>(`${this.root}/items/${encodeURIComponent(id)}?$select=${SELECT}`, {}, 'the item'));
  }

  async children(folder: DriveItem): Promise<DriveItem[]> {
    const items: DriveItem[] = [];
    let next: string | undefined = `${this.root}/items/${encodeURIComponent(folder.id)}/children?$select=${SELECT}&$top=200`;
    while (next !== undefined) {
      const page: { value: GraphItem[]; '@odata.nextLink'?: string } = await this.client.json(next, {}, `the folder ${JSON.stringify(folder.name)}`);
      items.push(...page.value.map(itemOf));
      next = page['@odata.nextLink'];
    }
    return items;
  }

  async read(file: DriveItem): Promise<Uint8Array> {
    if (!file.readable) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${JSON.stringify(file.name)} is a OneNote notebook, which the app can't read`);
    }
    const response = await this.client.call(`${this.root}/items/${encodeURIComponent(file.id)}/content`, {}, JSON.stringify(file.name));
    return new Uint8Array(await response.arrayBuffer());
  }

  async write(folder: DriveItem, name: string, bytes: Uint8Array, file?: DriveItem): Promise<DriveItem> {
    const what = JSON.stringify(name);
    const target = file === undefined ? `${this.root}/items/${encodeURIComponent(folder.id)}:/${encodeURIComponent(name)}:` : `${this.root}/items/${encodeURIComponent(file.id)}`;
    if (bytes.length <= SIMPLE_UPLOAD) {
      return itemOf(await this.client.json<GraphItem>(`${target}/content`, {
        method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes as Uint8Array<ArrayBuffer>,
      }, what));
    }
    const { uploadUrl } = await this.client.json<{ uploadUrl: string }>(`${target}/createUploadSession`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
    }, what);
    for (let start = 0; ; start += UPLOAD_PIECE) {
      const end = Math.min(start + UPLOAD_PIECE, bytes.length);
      // The session's URL carries its own authorization, and refuses the token
      const response = await this.client.bare(uploadUrl, {
        method: 'PUT', headers: { 'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}` }, body: bytes.slice(start, end),
      }, what);
      if (end === bytes.length) {
        return itemOf((await response.json()) as GraphItem);
      }
    }
  }

  async makeFolder(folder: DriveItem, name: string): Promise<DriveItem> {
    try {
      return itemOf(await this.client.json<GraphItem>(`${this.root}/items/${encodeURIComponent(folder.id)}/children`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
      }, `the folder ${JSON.stringify(name)}`));
    } catch (err) {
      if (!(err instanceof RpcError && err.code === Code.ALREADY_EXISTS)) {
        throw err;
      }
      const there = itemOf(await this.client.json<GraphItem>(
        `${this.root}/items/${encodeURIComponent(folder.id)}:/${encodeURIComponent(name)}?$select=${SELECT}`, {}, `the folder ${JSON.stringify(name)}`,
      ));
      if (there.kind !== 'folder') {
        throw err;
      }
      return there;
    }
  }

  async remove(item: DriveItem): Promise<void> {
    await this.client.call(`${this.root}/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' }, JSON.stringify(item.name));
  }

  // Graph answers 403 for a full drive's quota too
  private classify(status: number, { reason }: DriveFailure): RpcError | undefined {
    if ((status === 403 || status === 507) && reason === 'quotaLimitReached') {
      return this.client.full();
    }
    if (status === 503 || status === 509) {
      return new DriveError(Code.UNAVAILABLE, `${this.client.name} is busy: the app tries again soon`);
    }
    return undefined;
  }
}

function itemOf(item: GraphItem): DriveItem {
  const folder = item.folder !== undefined;
  return {
    id: item.id, name: item.name, kind: folder ? 'folder' : 'file', modified: item.lastModifiedDateTime ? Date.parse(item.lastModifiedDateTime) : 0,
    size: folder ? 0 : (item.size ?? 0), readable: folder || item.package === undefined,
  };
}

// Graph's error answer: { error: { code, message } }
function explain(body: unknown): DriveFailure {
  const error = (body as { error?: { code?: string; message?: string } } | undefined)?.error;
  return { reason: error?.code, message: error?.message };
}
