// The parts of a package's provenance check that read certificates (src/provenance/): DER's
// elements, lengths, object identifiers and times, a certificate's parts, the build's identity
// that Fulcio's extensions name, ECDSA's signatures and DSSE's pre-authentication encoding.
// Certificates come from a Sigstore of the tests' own and from Sigstore's trusted root.

import { describe, expect, it } from 'vitest';
import { fromPem, toBase64 } from '../src/provenance/bytes.ts';
import { parseCertificate } from '../src/provenance/certificate.ts';
import { children, includesOid, oid, readDer, time } from '../src/provenance/der.ts';
import { pae } from '../src/provenance/dsse.ts';
import { ProvenanceError } from '../src/provenance/errors.ts';
import { identity } from '../src/provenance/identity.ts';
import { rawSignature, verify } from '../src/provenance/signature.ts';
import { SIGSTORE_TRUSTED_ROOT } from '../src/provenance/trusted-root.ts';
import { fakeSigstore, type FakeAttestation } from '../src/provenance-testing.ts';

const bytes = (...values: number[]) => new Uint8Array(values);
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const utf8 = (value: string) => new TextEncoder().encode(value);

interface Attestations {
  attestations: { bundle: { verificationMaterial: { certificate: { rawBytes: string } } } }[];
}

/** The signing certificate, as DER, that the tests' own Sigstore issues for `attestation`. */
async function signingCertificate(attestation: Partial<FakeAttestation> = {}): Promise<Uint8Array> {
  const sigstore = await fakeSigstore(new Date('2026-06-01T12:00:00Z'));
  const answer = (await sigstore.attest({ name: 'candlestick', version: '1.2.0', sha512: btoa('x'.repeat(64)), ...attestation })) as Attestations;
  return fromBase64(answer.attestations[0]!.bundle.verificationMaterial.certificate.rawBytes);
}

/** Sigstore's root certificate authority's certificate, as DER, the last of its first chain. */
const authorityCertificate = () => {
  const certificates = SIGSTORE_TRUSTED_ROOT.certificateAuthorities[0]!.certChain.certificates;
  return fromBase64(certificates[certificates.length - 1]!.rawBytes);
};

function refusal(run: () => unknown): ProvenanceError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(ProvenanceError);
    return err as ProvenanceError;
  }
  throw new Error('it was accepted');
}

describe('DER', () => {
  it('reads an element with a short or a long length', () => {
    expect(readDer(bytes(0x04, 0x02, 0xaa, 0xbb, 0xcc), 0)).toEqual({ tag: 0x04, value: bytes(0xaa, 0xbb), whole: bytes(0x04, 0x02, 0xaa, 0xbb) });
    const long = new Uint8Array([0x04, 0x82, 0x01, 0x00, ...new Uint8Array(256).fill(7)]);
    const node = readDer(long, 0);
    expect(node.value.length).toBe(256);
    expect(node.whole.length).toBe(260);
  });

  it('reads the element at an offset, and a constructed one by its children', () => {
    const sequence = bytes(0x30, 0x06, 0x02, 0x01, 0x05, 0x04, 0x01, 0x09);
    expect(readDer(bytes(0xff, ...sequence), 1).whole).toEqual(sequence);
    expect(children(readDer(sequence, 0)).map(({ tag, value }) => [tag, [...value]])).toEqual([
      [0x02, [0x05]],
      [0x04, [0x09]],
    ]);
  });

  it('refuses an element that ends early, or whose length takes no byte or more than four', () => {
    expect(() => readDer(bytes(), 0)).toThrow('it ends early');
    expect(() => readDer(bytes(0x04), 0)).toThrow('it ends early');
    expect(() => readDer(bytes(0x04, 0x03, 0x00), 0)).toThrow('it ends early');
    expect(() => readDer(bytes(0x04, 0x82, 0x01), 0)).toThrow('it ends early');
    expect(() => readDer(bytes(0x04, 0x80), 0)).toThrow('a length is too long');
    expect(() => readDer(bytes(0x04, 0x85, 0, 0, 0, 0, 1, 0), 0)).toThrow('a length is too long');
    // A child that runs past its parent's end
    expect(() => children(readDer(bytes(0x30, 0x02, 0x04, 0x05), 0))).toThrow('it ends early');
  });

  it("reads an object identifier's dotted form, with arcs of many bytes and a first arc of 2", () => {
    expect(oid(bytes(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02))).toBe('1.2.840.10045.4.3.2');
    expect(oid(bytes(0x55, 0x1d, 0x25))).toBe('2.5.29.37');
    expect(oid(bytes(0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, 0x0c))).toBe('1.3.6.1.4.1.57264.1.12');
    expect(oid(bytes(0x88, 0x37, 0x03))).toBe('2.999.3');
  });

  it('finds an object identifier in a sequence of them', () => {
    const usage = bytes(0x30, 0x0a, 0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x03);
    expect(includesOid(usage, '1.3.6.1.5.5.7.3.3')).toBe(true);
    expect(includesOid(usage, '1.3.6.1.5.5.7.3.1')).toBe(false);
  });

  it("reads a UTCTime, whose two-digit years from 50 are the 1900s, and a GeneralizedTime", () => {
    const utc = (text: string) => time({ tag: 0x17, value: utf8(text), whole: bytes() });
    expect(utc('491231235959Z').toISOString()).toBe('2049-12-31T23:59:59.000Z');
    expect(utc('500101000000Z').toISOString()).toBe('1950-01-01T00:00:00.000Z');
    expect(time({ tag: 0x18, value: utf8('20260601210250Z'), whole: bytes() }).toISOString()).toBe('2026-06-01T21:02:50.000Z');
    expect(() => utc('2606012102Z')).toThrow("2606012102Z isn't a time");
    expect(() => utc('260601210250+0100')).toThrow("isn't a time");
    expect(() => time({ tag: 0x18, value: utf8('260601210250Z'), whole: bytes() })).toThrow("isn't a time");
  });
});

describe('a certificate', () => {
  it("reads a signing certificate's validity, key, issuer and extensions", async () => {
    const certificate = parseCertificate(await signingCertificate(), 'the signing certificate');
    expect(certificate.notBefore.toISOString()).toBe('2026-06-01T11:59:00.000Z');
    expect(certificate.notAfter.toISOString()).toBe('2026-06-01T12:09:00.000Z');
    expect(certificate.signatureHash).toBe('SHA-256');
    expect(certificate.isAuthority).toBe(false);
    expect(new TextDecoder().decode(certificate.issuer)).toContain('fake-sigstore');
    expect(readDer(certificate.publicKey, 0).whole).toEqual(certificate.publicKey);
    expect(certificate.extensions.get('2.5.29.15')?.critical).toBe(true);
    expect(certificate.extensions.get('2.5.29.37')?.critical).toBe(false);
    expect(includesOid(certificate.extensions.get('2.5.29.37')!.value, '1.3.6.1.5.5.7.3.3')).toBe(true);
  });

  it("reads Sigstore's root certificate authority as one, signed by its own key", async () => {
    const certificate = parseCertificate(authorityCertificate(), 'the root');
    expect(certificate.isAuthority).toBe(true);
    expect(certificate.issuer).toEqual(certificate.subject);
    expect(await verify(certificate.publicKey, certificate.signature, certificate.tbs, certificate.signatureHash)).toBe(true);
  });

  it("is refused, naming the certificate and what's wrong, when it ends early or isn't signed with ECDSA", async () => {
    const der = await signingCertificate();
    expect(refusal(() => parseCertificate(der.subarray(0, der.length - 1), 'the signing certificate'))).toMatchObject({
      reason: 'invalid',
      message: "the signing certificate isn't a certificate the app reads: it ends early",
    });
    // The outer signature algorithm's last byte, ecdsa-with-SHA256's 2, as an algorithm the app doesn't read
    const [, algorithm] = children(readDer(der, 0));
    const changed = der.slice();
    changed[algorithm!.whole.byteOffset - der.byteOffset + algorithm!.whole.length - 1] = 0x09;
    expect(refusal(() => parseCertificate(changed, 'the signing certificate')).message).toBe(
      "the signing certificate isn't a certificate the app reads: its signature algorithm isn’t ECDSA with SHA-256 or SHA-384",
    );
  });

  it("is read back from a log entry's base64 of its PEM, and nothing is read from text that isn't one", async () => {
    const der = await signingCertificate();
    const pem = `-----BEGIN CERTIFICATE-----\n${toBase64(der).replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
    expect(fromPem(btoa(pem), 'the entry')).toEqual(der);
    expect(fromPem(btoa('not a certificate'), 'the entry')).toEqual(new Uint8Array());
  });
});

describe("the build's identity", () => {
  it('names the repository, commit, workflow and issuer of a public repository', async () => {
    const certificate = parseCertificate(await signingCertificate({ commit: 'b'.repeat(40) }), 'the signing certificate');
    expect(identity(certificate, 'candlestick@1.2.0')).toEqual({
      repository: 'https://github.com/acme/candlestick',
      commit: 'b'.repeat(40),
      workflow: 'https://github.com/acme/candlestick/.github/workflows/release.yml@refs/tags/v1.2.0',
      issuer: 'https://token.actions.githubusercontent.com',
    });
  });

  it('is refused for a repository that was private, or that is neither on GitHub nor on GitLab', async () => {
    const read = async (attestation: Partial<FakeAttestation>) => {
      const certificate = parseCertificate(await signingCertificate(attestation), 'the signing certificate');
      return refusal(() => identity(certificate, 'candlestick@1.2.0'));
    };
    expect((await read({ visibility: 'private' })).message).toBe('candlestick@1.2.0 was built from https://github.com/acme/candlestick, which was private then, not public');
    expect((await read({ repository: 'https://example.com/acme/candlestick' })).message).toBe(
      "candlestick@1.2.0 was built from https://example.com/acme/candlestick, which isn't a repository on GitHub or GitLab",
    );
    expect((await read({ repository: 'https://github.com/acme' })).reason).toBe('invalid');
    expect(identity(parseCertificate(await signingCertificate({ repository: 'https://gitlab.com/acme/charts/candlestick' }), 'it'), 'it').repository).toBe(
      'https://gitlab.com/acme/charts/candlestick',
    );
  });

  it("is refused for a certificate without Fulcio's extensions", () => {
    const certificate = parseCertificate(authorityCertificate(), 'the root');
    expect(refusal(() => identity(certificate, 'candlestick@1.2.0')).message).toBe(
      "candlestick@1.2.0's signing certificate doesn't name the repository and commit it was built from",
    );
  });
});

describe('a signature', () => {
  it("is WebCrypto's r and s, each padded to the curve's size, from DER's", () => {
    // r with the leading zero that keeps its high bit unsigned, and a short s
    const der = bytes(0x30, 0x08, 0x02, 0x03, 0x00, 0x80, 0x01, 0x02, 0x01, 0x07);
    expect(rawSignature(der, 4)).toEqual(bytes(0, 0, 0x80, 0x01, 0, 0, 0, 0x07));
    expect(() => rawSignature(bytes(0x30, 0x08, 0x02, 0x03, 0x01, 0x02, 0x03, 0x02, 0x01, 0x07), 2)).toThrow('a signature is too long');
  });

  it("verifies with a P-256 or a P-384 key, and doesn't with another key, curve or a signature it can't read", async () => {
    const data = utf8('signed');
    const keys = async (namedCurve: string) => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve }, true, ['sign', 'verify']);
      const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: namedCurve === 'P-384' ? 'SHA-384' : 'SHA-256' }, pair.privateKey, data));
      return { spki, signature: derSignature(raw) };
    };
    const p256 = await keys('P-256');
    const p384 = await keys('P-384');
    expect(await verify(p256.spki, p256.signature, data)).toBe(true);
    expect(await verify(p384.spki, p384.signature, data)).toBe(true);
    expect(await verify(p256.spki, p256.signature, utf8('other'))).toBe(false);
    expect(await verify(p384.spki, p256.signature, data)).toBe(false);
    expect(await verify(p256.spki, p256.signature, data, 'SHA-384')).toBe(false);
    const p521 = await keys('P-521');
    expect(await verify(p521.spki, p521.signature, data)).toBe(false);
    expect(await verify(bytes(0x30, 0x01), p256.signature, data)).toBe(false);
    expect(await verify(p256.spki, bytes(0x30, 0x02, 0x02), data)).toBe(false);
  });

  it("is over DSSE's pre-authentication encoding, with the lengths in bytes", () => {
    expect(new TextDecoder().decode(pae('http://example.com/HelloWorld', utf8('hello world')))).toBe('DSSEv1 29 http://example.com/HelloWorld 11 hello world');
    expect(new TextDecoder().decode(pae('tÿpe', utf8('é')))).toBe('DSSEv1 5 tÿpe 2 é');
  });
});

/** WebCrypto's ECDSA signature, r and s, as DER's SEQUENCE of two INTEGERs. */
function derSignature(raw: Uint8Array): Uint8Array {
  const integer = (value: Uint8Array) => {
    let start = 0;
    while (start < value.length - 1 && value[start] === 0) start++;
    const unsigned = value[start]! & 0x80 ? [0, ...value.subarray(start)] : [...value.subarray(start)];
    return [0x02, unsigned.length, ...unsigned];
  };
  const half = raw.length / 2;
  const body = [...integer(raw.subarray(0, half)), ...integer(raw.subarray(half))];
  return new Uint8Array(body.length < 0x80 ? [0x30, body.length, ...body] : [0x30, 0x81, body.length, ...body]);
}
