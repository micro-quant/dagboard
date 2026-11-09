// A push of one commit over receive-pack: the commit object, the request that sends it with its
// trees and blobs as one pack, and what the server's status says of it.

import { LOCAL_AUTHOR } from '../../../sources/git-format.ts';
import { writePack, type PackObject } from '../../../sources/git-pack.ts';
import { concat, flush, pktLine, readPktLines } from '../wire.ts';
import { AGENT, ZERO } from './advertised.ts';

/** The commit of `tree` on `parent`, or a branch's first, by the app's local author at `seconds`, with `message`. */
export function pushedCommit(tree: string, parent: string | undefined, seconds: number, message: string): PackObject {
  const author = `${LOCAL_AUTHOR.name} <${LOCAL_AUTHOR.email}> ${seconds} +0000`;
  const parents = parent === undefined ? '' : `parent ${parent}\n`;
  return { type: 'commit', bytes: encoder.encode(`tree ${tree}\n${parents}author ${author}\ncommitter ${author}\n\n${message}\n`) };
}

/**
 * The receive-pack request that moves `ref` from `parent`, or makes it where there's none, to
 * `commit`, which the server takes only while the ref is still at `parent`, with `objects` as one pack.
 */
export async function pushRequest(ref: string, parent: string | undefined, commit: string, objects: readonly PackObject[]): Promise<Uint8Array> {
  return concat([pktLine(`${parent ?? ZERO} ${commit} ${ref}\0report-status ${AGENT}\n`), flush(), await writePack(objects)]);
}

/** What the status the server reports of a push to a ref says. */
interface PushStatus {
  /** Why the server couldn't unpack the pack, where it couldn't. */
  unpackError: string | undefined;
  /** Why the server refused the ref's update, where it did. */
  refused: string | undefined;
  /** Whether the server says it took the ref's update. */
  ok: boolean;
}

/** The status in the server's answer to a push to `ref` of the repo `where`, with report-status. */
export function readPushStatus(answer: Uint8Array, ref: string, where: string): PushStatus {
  const status = readPktLines(answer, where).lines;
  const unpacked = status.find((line) => line.startsWith('unpack '));
  const refused = status.find((line) => line.startsWith(`ng ${ref} `));
  return {
    unpackError: unpacked !== undefined && unpacked !== 'unpack ok' ? unpacked.slice('unpack '.length) : undefined,
    refused: refused?.slice(`ng ${ref} `.length),
    ok: status.includes(`ok ${ref}`),
  };
}

const encoder = new TextEncoder();
