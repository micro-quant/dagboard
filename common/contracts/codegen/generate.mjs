#!/usr/bin/env node
// Generates the proto code of the single-user edition and the shared code
// from the shared protos, the files in ../proto, and the subsets, the files in ../subsets, and
// from no other file:
//   ../shared/ts/<name>_pb.ts    protobuf-es messages and their JSON types, with 64-bit integers
//                                as strings, and services as descriptors only, for both
//   ../shared/py/<name>_pb2.py   Python messages, with no gRPC stubs, for the shared protos
// One run of grpcio-tools' protoc writes both for the shared protos: Python with its own generator,
// as faasd-worker's genproto.sh does, and TypeScript with protoc-gen-es, through protoc-gen-es.mjs.
// ../proto is its only import path, so a shared proto may import only another one, or one of
// Google's well-known types. A second run writes the subsets' TypeScript: a subset is the part of
// an enterprise proto that the single-user edition serves, and may import shared protos.
// The Python tools are pinned in requirements.txt and installed once into a virtualenv in
// ~/.cache/microquant. protoc-gen-es comes from npm. Nothing uses the Buf Schema Registry.
//
// From the repo root, after npm ci, with python3:
//   node common/contracts/codegen/generate.mjs           write ../shared
//   node common/contracts/codegen/generate.mjs --check   fail if the committed ../shared is out of date
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromBinary } from '@bufbuild/protobuf';
import { FileDescriptorSetSchema } from '@bufbuild/protobuf/wkt';

const here = dirname(fileURLToPath(import.meta.url));
const contracts = resolve(here, '..');
const root = resolve(contracts, '../..');
const protoDir = join(contracts, 'proto');
const subsetDir = join(contracts, 'subsets');
const sharedDir = join(contracts, 'shared');
const requirements = join(here, 'requirements.txt');
const wellKnown = 'google/protobuf/';

/**
 * The shared protos: the files in ../proto, by name.
 * @returns {string[]}
 */
function sharedProtos() {
  return readdirSync(protoDir).filter((name) => name.endsWith('.proto')).sort();
}

/**
 * The subsets: the files in ../subsets, by name.
 * @returns {string[]}
 */
function subsetProtos() {
  return readdirSync(subsetDir).filter((name) => name.endsWith('.proto')).sort();
}

/**
 * Runs a command, with its output on stderr. Exits if it fails.
 * @param {string} command
 * @param {string[]} args
 * @param {string} [cwd]
 */
function run(command, args, cwd = root) {
  try {
    execFileSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
  } catch {
    console.error(`Failed: ${command} ${args.join(' ')}`);
    process.exit(1);
  }
}

/**
 * A Python with requirements.txt installed: a virtualenv in the cache, made the first time and
 * named by the file's hash, so that changing a version makes a new one.
 * @returns {string}
 */
function codegenPython() {
  const key = createHash('sha256').update(readFileSync(requirements)).digest('hex').slice(0, 16);
  const cache = process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  const venv = join(cache, 'microquant/contracts-codegen', key);
  const installed = join(venv, '.installed');
  if (!existsSync(installed)) {
    console.error(`Installing ${relative(root, requirements)} into ${venv}`);
    rmSync(venv, { recursive: true, force: true });
    run('python3', ['-m', 'venv', venv]);
    run(join(venv, 'bin/python'), [
      ...['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check'],
      ...['-r', requirements],
    ]);
    writeFileSync(installed, '');
  }
  return join(venv, 'bin/python');
}

/**
 * Runs grpcio-tools' protoc on files, with protoc-gen-es writing their TypeScript into out/ts, and
 * returns the names of the files it read. Exits if it fails.
 * @param {string} python
 * @param {string} out
 * @param {string} cwd
 * @param {string[]} args the import paths and other generators
 * @param {string[]} files
 * @returns {string[]}
 */
function protoc(python, out, cwd, args, files) {
  const inputs = join(out, 'inputs.binpb');
  run(
    python,
    [
      ...['-m', 'grpc_tools.protoc', ...args],
      `--descriptor_set_out=${inputs}`,
      '--include_imports',
      `--plugin=protoc-gen-es=${join(here, 'protoc-gen-es.mjs')}`,
      '--es_opt=target=ts,json_types=true,erasable_syntax=true,import_extension=ts',
      `--es_out=${join(out, 'ts')}`,
      ...files,
    ],
    cwd,
  );
  const read = fromBinary(FileDescriptorSetSchema, readFileSync(inputs)).file.map((f) => f.name);
  rmSync(inputs);
  return read.filter((name) => !name.startsWith(wellKnown));
}

/**
 * Generates the code for the shared protos into out/ts and out/py, and for the subsets into out/ts.
 * Exits if protoc read a file that it shouldn't have.
 * @param {string} out
 */
function generate(out) {
  const python = codegenPython();
  const protos = sharedProtos();
  const subsets = subsetProtos();
  mkdirSync(join(out, 'ts'));
  mkdirSync(join(out, 'py'));
  const twice = subsets.filter((name) => protos.includes(name));
  if (twice.length > 0) {
    console.error(`${twice.join(', ')} is both a shared proto and a subset.`);
    process.exit(1);
  }
  const unlisted = protoc(python, out, protoDir, ['--proto_path=.', `--python_out=${join(out, 'py')}`], protos)
    .filter((name) => !protos.includes(name));
  if (unlisted.length > 0) {
    console.error(`protoc read ${unlisted.join(', ')}, which isn't a shared proto in common/contracts/proto.`);
    console.error('A shared proto may import only shared protos and Google\'s well-known types.');
    process.exit(1);
  }
  const outside = protoc(python, out, subsetDir, ['--proto_path=.', `--proto_path=${protoDir}`], subsets)
    .filter((name) => !protos.includes(name) && !subsets.includes(name));
  if (outside.length > 0) {
    console.error(`protoc read ${outside.join(', ')}, which is neither a shared proto nor a subset.`);
    process.exit(1);
  }
  // Every module must load with faasd-worker's protobuf.
  const load = 'import sys; sys.path.insert(0, sys.argv[1]); [__import__(m) for m in sys.argv[2:]]';
  const modules = protos.map((name) => name.replace(/\.proto$/, '_pb2'));
  run(python, ['-I', '-c', load, join(out, 'py'), ...modules]);
  rmSync(join(out, 'py/__pycache__'), { recursive: true, force: true });
}

/**
 * The files under dir, by path relative to it, with their contents. Python's caches are skipped.
 * @param {string} dir
 * @returns {Map<string, string>}
 */
function readTree(dir) {
  const files = new Map();
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || path.split(sep).includes('__pycache__')) continue;
    files.set(relative(dir, path).split(sep).join('/'), readFileSync(path, 'utf8'));
  }
  return files;
}

const where = relative(root, sharedDir).split(sep).join('/');
const tmp = mkdtempSync(join(tmpdir(), 'mq-contracts-'));
try {
  generate(tmp);
  const generated = readTree(tmp);
  if (process.argv.includes('--check')) {
    const committed = readTree(sharedDir);
    const problems = [];
    for (const [path, text] of generated) {
      if (!committed.has(path)) problems.push(`${where}/${path} is missing.`);
      else if (committed.get(path) !== text) problems.push(`${where}/${path} is out of date.`);
    }
    for (const path of committed.keys()) {
      if (!generated.has(path)) problems.push(`${where}/${path} isn't generated from a shared proto or a subset.`);
    }
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      console.error('Run node common/contracts/codegen/generate.mjs from the repo root and commit the result.');
      process.exit(1);
    }
    console.log(`${where} is up to date with the shared protos and the subsets.`);
  } else {
    rmSync(sharedDir, { recursive: true, force: true });
    cpSync(tmp, sharedDir, { recursive: true });
    console.log(`Wrote ${generated.size} files in ${where} from ${sharedProtos().length} shared protos and ${subsetProtos().length} subsets.`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
