import type { Project } from "./db/schema";
import { listAgents, listLabels, listMilestones } from "./services/catalog";
import { ServiceError, humanNames } from "./services/core";
import { threadsOfTask, type ThreadCard } from "./services/messages";
import { getTask, type TaskDetail } from "./services/tasks";

export interface TaskOptions {
  milestones: { id: number; name: string }[];
  labels: { id: number; name: string; color: string }[];
  assignees: string[];
}

export type TaskView = { ok: true; task: TaskDetail; threads: ThreadCard[]; options: TaskOptions } | { ok: false; key: string; error: string };

/** Everything the task sheet and the full task page need, or the reason the key can't be shown. */
export function loadTaskForSheet(project: Project, key: string): TaskView {
  try {
    const task = getTask(project, key);
    const agents = listAgents(project).map((a) => a.name);
    return {
      ok: true,
      task,
      threads: threadsOfTask(project, key),
      options: {
        milestones: listMilestones(project).map((m) => ({ id: m.id, name: m.name })),
        labels: listLabels(project).map((l) => ({ id: l.id, name: l.name, color: l.color })),
        assignees: [...new Set([...humanNames(), ...agents, ...(task.assignee ? [task.assignee] : [])])],
      },
    };
  } catch (e) {
    if (e instanceof ServiceError) return { ok: false, key, error: e.message };
    throw e;
  }
}
