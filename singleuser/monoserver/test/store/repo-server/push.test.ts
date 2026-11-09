// A push of one commit over receive-pack: the commit object, the request's command, and what the
// server's status says of it.

import { describe, expect, it } from 'vitest';
import { pushedCommit, pushRequest, readPushStatus } from '../../../src/store/repo/server/push.ts';
import { concat, flush, pktLine } from '../../../src/store/repo/wire.ts';

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
// A pkt-line as git writes it: its length, with the 4 digits', in hex, then the line
const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`;

const TREE = 't'.repeat(40);
const PARENT = 'p'.repeat(40);
const COMMIT = 'c'.repeat(40);
const REF = 'refs/heads/main';

describe('pushedCommit', () => {
  it('makes a commit on its parent by the app, at the second given', () => {
    expect(decode(pushedCommit(TREE, PARENT, 1700000000, 'Sync').bytes)).toBe(
      `tree ${TREE}\nparent ${PARENT}\nauthor dagboard.ai <noreply@dagboard.ai> 1700000000 +0000\ncommitter dagboard.ai <noreply@dagboard.ai> 1700000000 +0000\n\nSync\n`,
    );
  });

  it('makes a branch\'s first commit with no parent', () => {
    const made = pushedCommit(TREE, undefined, 0, 'First');
    expect(made.type).toBe('commit');
    expect(decode(made.bytes)).toBe(`tree ${TREE}\nauthor dagboard.ai <noreply@dagboard.ai> 0 +0000\ncommitter dagboard.ai <noreply@dagboard.ai> 0 +0000\n\nFirst\n`);
  });
});

describe('pushRequest', () => {
  it('moves the ref from its parent to the commit, asking for report-status, then sends the pack', async () => {
    const request = decode(await pushRequest(REF, PARENT, COMMIT, []));
    expect(request.startsWith(`${pkt(`${PARENT} ${COMMIT} ${REF}\0report-status agent=dagboard.ai\n`)}0000PACK`)).toBe(true);
  });

  it('makes the ref from the zero SHA-1 where there\'s no parent', async () => {
    expect(decode(await pushRequest(REF, undefined, COMMIT, []))).toContain(`${'0'.repeat(40)} ${COMMIT} ${REF}\0`);
  });
});

describe('readPushStatus', () => {
  const status = (...lines: string[]) => concat([...lines.map((line) => pktLine(`${line}\n`)), flush()]);

  it('reads a push the server took', () => {
    expect(readPushStatus(status('unpack ok', `ok ${REF}`), REF, 'repo')).toEqual({ unpackError: undefined, refused: undefined, ok: true });
  });

  it('reads why the server couldn\'t unpack the pack, or refused the ref', () => {
    expect(readPushStatus(status('unpack index-pack failed', `ng ${REF} unpacker error`), REF, 'repo'))
      .toEqual({ unpackError: 'index-pack failed', refused: 'unpacker error', ok: false });
    expect(readPushStatus(status('unpack ok', `ng ${REF} cannot lock ref`), REF, 'repo'))
      .toEqual({ unpackError: undefined, refused: 'cannot lock ref', ok: false });
  });

  it('reads the status of the ref pushed alone', () => {
    expect(readPushStatus(status('unpack ok', 'ok refs/heads/other', 'ng refs/heads/mainline no'), REF, 'repo'))
      .toEqual({ unpackError: undefined, refused: undefined, ok: false });
  });
});
