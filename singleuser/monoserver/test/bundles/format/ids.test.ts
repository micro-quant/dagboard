// The ids a format 1 bundle holds: dagboards' and settings' ids, temporary bricks' ids and their
// runtimes, and runtimes' ids as one string.

import { fromJson } from '@bufbuild/protobuf';
import { Code } from '@microquant/contracts/rpc';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { describe, expect, it } from 'vitest';
import { checkBrickId, checkId, checkRuntime, runtimeKey } from '../../../src/bundles/format/ids.ts';
import { PYODIDE_ID } from '../fixtures.ts';

const refused = expect.objectContaining({ code: Code.INVALID_ARGUMENT });

describe('checkId', () => {
  it('takes non-empty, well-formed ids with no spaces at their ends', () => {
    for (const id of ['a', 'Market Movers', 'Ünïcødé 📈', '.hidden', 'a/b']) {
      expect(() => checkId(id, 'dagboard')).not.toThrow();
    }
  });

  it('refuses empty ids, spaces at the ends and lone surrogates, saying where', () => {
    for (const id of ['', ' a', 'a ', 'a\uD800', '\uDC00a']) {
      expect(() => checkId(id, 'dagboard')).toThrow(refused);
    }
    expect(() => checkId(' a', 'setting', 'manifest.json: settings[0]'))
      .toThrow('manifest.json: settings[0]: a setting id must be non-empty, without spaces at its ends: " a"');
    expect(() => checkId('a\uD800', 'dagboard')).toThrow('the bundle: a dagboard id must be well-formed Unicode');
  });
});

describe('checkBrickId', () => {
  it('takes temporary bricks\' ids', () => {
    expect(() => checkBrickId('_private/up', 'the bundle')).not.toThrow();
  });

  it('refuses the app\'s built-ins, other ids and a bad name', () => {
    expect(() => checkBrickId('_root.lib/brickutils/math.add', 'here')).toThrow(/built-in bricks, which bundles name but don't copy/);
    for (const id of ['up', '_private/a/b', '_private/', '_private/ a']) {
      expect(() => checkBrickId(id, 'here')).toThrow(refused);
    }
  });
});

describe('checkRuntime', () => {
  it('refuses a brick that names no runtime', () => {
    expect(() => checkRuntime('_private/up', fromJson(FunctionInfoSchema, { metadata: { runtimeEnvId: PYODIDE_ID } }), 'here')).not.toThrow();
    expect(() => checkRuntime('_private/up', fromJson(FunctionInfoSchema, { metadata: {} }), 'here'))
      .toThrow('here: the brick _private/up has no runtime_env_id');
  });
});

describe('runtimeKey', () => {
  it('joins a runtime\'s id into one string, with empty parts for those it lacks', () => {
    expect(runtimeKey({ $typeName: 'mq.runtime.RuntimeEnvironmentId', ...PYODIDE_ID })).toBe('["_root","lib","pyodide"]');
    expect(runtimeKey(undefined)).toBe('["","",""]');
  });
});
