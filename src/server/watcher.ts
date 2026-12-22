import fs from "node:fs";
import path from "node:path";
import { watch, type FSWatcher } from "chokidar";
import { subscribe } from "./events";
import { onFileChanged, reindexProject, watchTargets } from "./services/docs";
import { listProjects, projectsRoot } from "./services/projects";

const g = globalThis as unknown as { __kanbanWatcher?: FSWatcher; __kanbanWatcherSub?: () => void; __kanbanWatchKey?: string };

/** What decides the watch set and the index: roots and decision sources of unarchived projects. */
const configKey = () => JSON.stringify(listProjects().map((p) => [p.id, p.docRoots, p.decisionSource]));

/**
 * Watches only the doc roots and decision sources of unarchived projects. Polling, because file
 * events from a Windows host don't reliably reach a Docker Desktop container.
 */
export function startWatcher(): void {
  void restart();
  // re-arm when the founder changes a project's roots or decision source, or (un)archives one
  g.__kanbanWatcherSub ??= subscribe((e) => {
    if (e.type === "settings" && configKey() !== g.__kanbanWatchKey) void restart();
  });
}

async function restart(): Promise<void> {
  g.__kanbanWatchKey = configKey();
  await g.__kanbanWatcher?.close();
  for (const p of listProjects()) {
    try {
      reindexProject(p);
    } catch (e) {
      console.error(`[kanban] indexing ${p.slug} failed:`, e);
    }
  }
  const root = projectsRoot();
  const targets = watchTargets()
    .map((t) => path.join(root, t))
    .filter((t) => fs.existsSync(t));
  if (!targets.length) return;
  const onFile = (abs: string) => {
    try {
      onFileChanged(path.relative(root, abs).split(path.sep).join("/"));
    } catch (e) {
      console.error("[kanban] reindex failed:", e);
    }
  };
  g.__kanbanWatcher = watch(targets, { usePolling: true, interval: 2000, binaryInterval: 2000, ignoreInitial: true, ignored: /(^|[\\/])(node_modules|\.git)([\\/]|$)/ })
    .on("add", onFile)
    .on("change", onFile)
    .on("unlink", onFile)
    .on("error", (err) => console.error("[kanban] watcher error:", err));
}
