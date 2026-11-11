// The hygiene scan's exceptions (hygiene.mjs): matches of its rules against the closed-source
// paths, internal hosts and addresses, and cloud projects that belong in the repo. Each names its
// rule, its term, as a RegExp that matches all of it, the file or folder it's allowed in, or none for
// everywhere, and why it belongs. A match that isn't the point of the code or the test it's in gets a
// placeholder, such as an address at example.com, rather than an entry here.

// The closed-source folders, as the checks that keep them out name them
const CLOSED = /^(?:multiuser\/|suserver)$/;

/** @type {readonly import('./hygiene.mjs').Allowed[]} */
export const ALLOWED = [
  {
    rule: 'private-path',
    term: CLOSED,
    file: 'common/workspace',
    reason: "the workspace's checks, this scan's own rule among them, and their tests and README, name the closed-source folders that they keep out of the open-source code",
  },
  {
    rule: 'private-path',
    term: /^multiuser\/$/,
    file: 'singleuser/client/app/vite/artifact-scan.ts',
    reason: "the app's artifact scan looks for the enterprise paths in a build",
  },
  {
    rule: 'private-path',
    term: /^multiuser\/$/,
    file: 'singleuser/client/app/test/artifact-scan.test.ts',
    reason: "the artifact scan's tests give it builds that name the enterprise paths",
  },
  {
    rule: 'private-path',
    term: /^multiuser\/$/,
    file: 'singleuser/client/app/test/no-enterprise-modules.test.ts',
    reason: 'the test builds the app with an import from an enterprise path, which the build must refuse',
  },
  {
    rule: 'internal-email',
    term: /^admin@microquant\.io$/,
    file: 'common/conformance',
    reason: "the conformance suite's default user, whom both editions' targets call as and the shared fixtures' responses name as an author",
  },
  {
    rule: 'internal-email',
    term: /^support@microquant\.ai$/,
    file: 'singleuser/site',
    reason: "the product's published support address, which the legal pages give for privacy requests unless the build sets another",
  },
  {
    rule: 'internal-email',
    term: /^[\w.%+-]+@microquant\.(?:io|ai)$/i,
    file: 'singleuser/site/test/pages.test.ts',
    reason: "the tests of the privacy address's check, which takes an address at the product's domain and refuses one at the multi-user edition's",
  },
  {
    rule: 'internal-email',
    term: /^ops@microquant\.io$/i,
    file: 'singleuser/client/app/test/artifact-scan.test.ts',
    reason: "the artifact scan's tests give it builds that hold an address at the multi-user edition's domain",
  },
];
