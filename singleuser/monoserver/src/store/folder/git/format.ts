// An object of the repo, as git stores it: its type and its bytes, and what a commit's bytes say
// of its tree and its parents.

/** An object of the repo: its type and its bytes. */
export interface GitObject {
  type: 'commit' | 'tree' | 'blob' | 'tag';
  bytes: Uint8Array;
}

// A commit's tree, and its parents
export const treeOf = ({ bytes }: GitObject): string => {
  const tree = /^tree ([0-9a-f]{40})$/m.exec(new TextDecoder().decode(bytes))?.[1];
  if (tree === undefined) throw new Error("a commit in the repo has no tree");
  return tree;
};

export function parentsOf({ bytes }: GitObject): string[] {
  const text = new TextDecoder().decode(bytes);
  const header = text.slice(0, text.indexOf('\n\n'));
  return [...header.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((match) => match[1]!);
}
