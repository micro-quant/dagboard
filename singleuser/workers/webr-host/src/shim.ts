// The shim that runs in webR's own worker before webR's script, which the host prepends to
// it (browser.ts), for what webR's worker needs in the app's frame:
//
// - **eval.** Emscripten evaluates each shared library's JavaScript (EM_ASM), 115 times while R
//   starts, and webR runs R's eval_js() with eval. The frame's policy has no 'unsafe-eval', and
//   neither has the app's page, so where eval is blocked, the shim runs the code as a script from a
//   blob: URL, which the policies allow, or a data: URL where the worker can't import from blob:
//   ones, as in WebKit's. It must give back the value, since Emscripten keeps each EM_ASM's function
//   to call later: mounting a package is one of them.
// - **Files.** In the frame, the worker is in an opaque origin, and can load nothing from
//   the app's: the host passes it the files the window fetched for it (relay.ts). webR asks for its
//   files in four ways, which the shim answers for URLs under the assets' folder: importScripts, for
//   R.js; fetch, for R.wasm; and XMLHttpRequest, synchronous, for the shared libraries and the files
//   of R's library that it reads on first use (Emscripten's lazy files), with a HEAD for each
//   file's length first. The files R reads while it starts come with RELAY; any other comes
//   synchronously, through a SharedArrayBuffer: the shim posts the URL to the host and waits on the
//   buffer, and the host writes the file's status and length, and then its bytes. Where RELAY names
//   no folder, as in `vite dev`, where the worker is in the app's origin, webR loads its files itself.
// - **WebKit's Blobs.** webR mounts an image of files, such as a package's, from a Blob of its bytes,
//   and reads them with FileReaderSync, which fails in WebKit's worker from a data: URL for a Blob
//   of a megabyte or more. In such a worker, the Blobs keep their bytes, and FileReaderSync reads
//   those.
//
// webrWorkerShim is the shim: WORKER_SHIM is its source, so it must use only its arguments and the
// worker's globals.

/** What the host posts to webR's worker first, with the port the shim asks for files on. */
export const SHIM_RELAY = 'mq-webr:relay';

/** A file the host passes up front: its status, and its bytes. */
export interface PassedFile {
  status: number;
  bytes: Uint8Array;
}

/** What the host posts first. */
export interface ShimRelay {
  type: typeof SHIM_RELAY;
  /** The assets' folder, ending in `/`, whose files the shim answers for, or none where webR loads them itself. */
  assets?: string;
  /** [state, status, length], over a SharedArrayBuffer, for the files the shim asks for synchronously. */
  control?: Int32Array;
  /** The files R reads while it starts, by URL. */
  files: Record<string, PassedFile>;
}

/** What the shim posts to the host on the port. */
export type FromShim = { type: 'get'; url: string } | { type: 'take'; buffer: SharedArrayBuffer };

// The worker's globals that the shim replaces, loosely typed, since it runs as text
interface ShimScope {
  importScripts(...urls: string[]): void;
  fetch(input: unknown, init?: unknown): Promise<Response>;
  eval: (code: unknown) => unknown;
  Blob: typeof Blob;
  XMLHttpRequest: unknown;
  location: { protocol: string };
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  __mqWebREval?: unknown;
}

/** Replaces the worker's eval, importScripts, fetch and XMLHttpRequest, as the module's comment says. */
function webrWorkerShim(relayType: string): void {
  const scope = self as unknown as ShimScope;
  const realImportScripts = scope.importScripts.bind(scope);
  const realFetch = scope.fetch.bind(scope);
  const RealXMLHttpRequest = scope.XMLHttpRequest as new () => XMLHttpRequest;
  let assets: string | undefined;
  let port: MessagePort | undefined;
  let control: Int32Array | undefined;
  // Passed up front, or read once for a HEAD and then its GET
  const files = new Map<string, PassedFile>();

  scope.addEventListener('message', (event) => {
    const data = event.data as Partial<ShimRelay> | null;
    if (data?.type !== relayType) {
      return;
    }
    event.stopImmediatePropagation();
    assets = data.assets;
    control = data.control;
    port = event.ports[0];
    for (const [url, file] of Object.entries(data.files ?? {})) {
      files.set(url, file);
    }
  });

  const ours = (url: string): boolean => assets !== undefined && url.startsWith(assets);

  // A file under the assets, synchronously: passed up front, or through the buffer
  const get = (url: string, keep: boolean): PassedFile => {
    const known = files.get(url);
    if (known !== undefined) {
      if (!keep) {
        files.delete(url);
      }
      return known;
    }
    if (control === undefined || port === undefined) {
      return { status: 0, bytes: new Uint8Array(0) };
    }
    Atomics.store(control, 0, 0);
    port.postMessage({ type: 'get', url });
    Atomics.wait(control, 0, 0);
    const status = Atomics.load(control, 1);
    const length = Atomics.load(control, 2);
    const buffer = new SharedArrayBuffer(Math.max(length, 1));
    port.postMessage({ type: 'take', buffer });
    Atomics.wait(control, 0, 1);
    const file = { status, bytes: new Uint8Array(buffer, 0, length).slice() };
    if (keep) {
      files.set(url, file);
    }
    return file;
  };

  // A script, from a blob: URL, or a data: URL where the worker can't import from blob: URLs
  let blobScripts = true;
  const importText = (text: string): void => {
    if (blobScripts) {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
      try {
        realImportScripts(url);
        return;
      } catch (err) {
        if (err instanceof SyntaxError) {
          throw err;
        }
        blobScripts = false;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    realImportScripts(`data:text/javascript;base64,${btoa(binary)}`);
  };

  scope.importScripts = (...urls: string[]) => {
    for (const url of urls.map(String)) {
      if (!ours(url)) {
        realImportScripts(url);
        continue;
      }
      const { status, bytes } = get(url, false);
      if (status !== 200) {
        throw new Error(`could not import ${url}: ${status}`);
      }
      importText(new TextDecoder().decode(bytes));
    }
  };

  scope.fetch = async (input: unknown, init?: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!ours(url)) {
      return realFetch(input, init);
    }
    const { status, bytes } = get(url, false);
    const type = url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
    return new Response(status === 200 ? (bytes as Uint8Array<ArrayBuffer>) : null, { status: status || 502, headers: { 'Content-Type': type } });
  };

  // Where the policy blocks eval, code runs as a script: an expression's value, or else statements,
  // whose value is lost. Emscripten ends the function it evaluates for each EM_ASM and EM_JS with a
  // semicolon, which closes the expression it's wrapped in, so the trailing ones come off first; the
  // statements it falls back to run the code as it came.
  let blocked = false;
  try {
    (0, scope.eval)('0');
  } catch {
    blocked = true;
  }
  if (blocked) {
    scope.eval = (code: unknown) => {
      if (typeof code !== 'string') {
        return code;
      }
      try {
        importText(`self.__mqWebREval = (\n${code.replace(/[\s;]+$/, '')}\n);`);
      } catch (err) {
        if (!(err instanceof SyntaxError)) {
          throw err;
        }
        scope.__mqWebREval = undefined;
        importText(code);
      }
      const result = scope.__mqWebREval;
      scope.__mqWebREval = undefined;
      return result;
    };
  }

  if (scope.location.protocol === 'data:') {
    const bytesOf = new WeakMap<Blob, Uint8Array>();
    const RealBlob = scope.Blob;
    scope.Blob = class extends RealBlob {
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(parts, options);
        const [part] = parts;
        if (parts.length === 1 && part instanceof ArrayBuffer) {
          bytesOf.set(this, new Uint8Array(part));
        } else if (parts.length === 1 && ArrayBuffer.isView(part)) {
          bytesOf.set(this, new Uint8Array(part.buffer as ArrayBuffer, part.byteOffset, part.byteLength));
        }
      }
    };
    // A slice is a Blob of the original class, whose slices keep the bytes too
    const slice = RealBlob.prototype.slice;
    RealBlob.prototype.slice = function (this: Blob, start = 0, end = this.size, type?: string) {
      const part = slice.call(this, start, end, type);
      const bytes = bytesOf.get(this);
      if (bytes !== undefined) {
        bytesOf.set(part, bytes.subarray(start, end));
      }
      return part;
    };
    const readAsArrayBuffer = FileReaderSync.prototype.readAsArrayBuffer;
    FileReaderSync.prototype.readAsArrayBuffer = function (this: FileReaderSync, blob: Blob) {
      const bytes = bytesOf.get(blob);
      return bytes !== undefined ? bytes.slice().buffer : readAsArrayBuffer.call(this, blob);
    };
  }

  // A request for a file under the assets, answered as above; any other goes to the real one
  class RelayedXMLHttpRequest {
    readyState = 0;
    status = 0;
    statusText = '';
    response: unknown = null;
    responseText = '';
    responseType = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onreadystatechange: (() => void) | null = null;
    private headers: Record<string, string> = {};
    private method = 'GET';
    private url = '';
    private async = true;
    private length = 0;
    private real: XMLHttpRequest | undefined;

    open(method: string, url: string | URL, async = true): void {
      this.method = method.toUpperCase();
      this.url = String(url);
      this.async = async;
      this.readyState = 1;
      if (!ours(this.url)) {
        const real = new RealXMLHttpRequest();
        this.real = real;
        real.onload = () => this.copy(real, this.onload);
        real.onerror = () => this.copy(real, this.onerror);
        real.open(method, url, async);
      }
    }

    // A real request's answer, as this one's
    private copy(real: XMLHttpRequest, then: (() => void) | null): void {
      this.readyState = real.readyState;
      this.status = real.status;
      this.statusText = real.statusText;
      this.response = real.response;
      this.responseText = real.responseType === '' || real.responseType === 'text' ? real.responseText : '';
      this.onreadystatechange?.();
      then?.();
    }

    setRequestHeader(name: string, value: string): void {
      this.headers[name.toLowerCase()] = value;
      this.real?.setRequestHeader(name, value);
    }

    overrideMimeType(type: string): void {
      this.real?.overrideMimeType(type);
    }

    getResponseHeader(name: string): string | null {
      if (this.real !== undefined) {
        return this.real.getResponseHeader(name);
      }
      return name.toLowerCase() === 'content-length' ? String(this.length) : null;
    }

    getAllResponseHeaders(): string {
      return this.real !== undefined ? this.real.getAllResponseHeaders() : `content-length: ${this.length}\r\n`;
    }

    send(body?: XMLHttpRequestBodyInit | null): void {
      const real = this.real;
      if (real !== undefined) {
        real.responseType = this.responseType as XMLHttpRequestResponseType;
        real.send(body);
        if (!this.async) {
          this.copy(real, null);
        }
        return;
      }
      // A HEAD keeps the file for the GET that follows it
      const { status, bytes } = get(this.url, this.method === 'HEAD');
      const range = /^bytes=(\d+)-(\d+)$/.exec(this.headers.range ?? '');
      const part = range ? bytes.subarray(Number(range[1]), Number(range[2]) + 1) : bytes;
      this.status = status;
      this.statusText = status === 200 ? 'OK' : '';
      this.length = bytes.length;
      if (this.method !== 'HEAD') {
        if (this.responseType === 'arraybuffer') {
          this.response = part.slice().buffer;
        } else {
          this.responseText = new TextDecoder().decode(part);
          this.response = this.responseText;
        }
      }
      this.readyState = 4;
      const done = () => {
        this.onreadystatechange?.();
        (status === 0 ? this.onerror : this.onload)?.();
      };
      if (this.async) {
        setTimeout(done);
      } else {
        done();
      }
    }

    abort(): void {
      this.real?.abort();
    }
  }
  scope.XMLHttpRequest = RelayedXMLHttpRequest;
}

/** The shim, as the text that the host puts before webR's worker script. */
export const WORKER_SHIM = `(${webrWorkerShim.toString()})(${JSON.stringify(SHIM_RELAY)});\n`;
