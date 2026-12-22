export interface TreeNode<E> {
  name: string;
  /** Folder key (the path up to here); for files, the entry's full path. */
  key: string;
  children: TreeNode<E>[];
  entry?: E;
}

/** Nests flat doc paths into folders, dropping the directories every path shares (e.g. `pms/docs/`). */
export function buildTree<E extends { path: string }>(entries: E[]): TreeNode<E>[] {
  const dirs = entries.map((e) => e.path.split("/").slice(0, -1));
  let common = dirs[0] ?? [];
  for (const d of dirs) {
    let i = 0;
    while (i < common.length && common[i] === d[i]) i++;
    common = common.slice(0, i);
  }
  const root: TreeNode<E> = { name: "", key: "", children: [] };
  for (const e of entries) {
    const parts = e.path.split("/").slice(common.length);
    let node = root;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      let child = node.children.find((c) => c.name === part && !!c.entry === isFile);
      if (!child) {
        child = { name: part, key: isFile ? e.path : `${node.key}/${part}`, children: [], entry: isFile ? e : undefined };
        node.children = [...node.children, child];
      }
      node = child;
    });
  }
  return root.children;
}
