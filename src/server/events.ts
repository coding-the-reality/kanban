import { EventEmitter } from "node:events";
import { STATUSES, type Status } from "./db/schema";
import type { Notice } from "./notices";

/** A task's state after the commit; `statusChanged` is true only when that write moved it to `status`. */
export interface TaskEvent {
  type: "task";
  project: string;
  key: string;
  status: Status;
  labels: string[];
  statusChanged: boolean;
  /** Who holds the review (claim_review). */
  reviewer: string | null;
  /** This write cleared a review claim (released or expired), so the review is up for grabs again. */
  reviewOpened: boolean;
  archived: boolean;
}

/** `project` is the slug; settings events are app-wide (projects list, backups). */
export type BoardEvent =
  | TaskEvent
  | { type: "tasks"; project: string }
  | { type: "doc"; project: string; path: string }
  | { type: "comments"; project: string; path: string }
  | { type: "agents"; project: string }
  /** Anything in the QA ledger changed (inventory, cases, runs, results). */
  | { type: "qa"; project: string }
  /** A message thread (posted, read, resolved, hidden) or a working area changed. */
  | { type: "messages"; project: string }
  /** Human-readable changes for the founder's notifications; one per write. */
  | { type: "notices"; items: Notice[] }
  | { type: "settings" };

/** What services hand to write(): it fills in a task event's state after commit. */
export type PendingEvent = Exclude<BoardEvent, TaskEvent> | Pick<TaskEvent, "type" | "project" | "key">;

const g = globalThis as unknown as { __kanbanBus?: EventEmitter };

function bus(): EventEmitter {
  if (!g.__kanbanBus) {
    g.__kanbanBus = new EventEmitter();
    g.__kanbanBus.setMaxListeners(0);
  }
  return g.__kanbanBus;
}

export function emit(event: BoardEvent): void {
  bus().emit("event", event);
}

export function subscribe(listener: (event: BoardEvent) => void): () => void {
  bus().on("event", listener);
  return () => bus().off("event", listener);
}

// ---------- filtered streams (unattended watchers, e.g. reviewers waiting for in_review) ----------

export interface EventFilter {
  project?: string;
  status?: Status;
  /** Any of these (OR). */
  labels: string[];
}

/** `?project=kioku&status=in_review&label=web` (label repeatable or comma-separated). No params: everything. */
export function parseEventFilter(params: URLSearchParams): EventFilter | string {
  const project = params.get("project")?.trim() || undefined;
  const status = params.get("status")?.trim() || undefined;
  const labels = params.getAll("label").flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  if (status && !STATUSES.includes(status as Status)) return `Unknown status "${status}". Use one of: ${STATUSES.join(", ")}`;
  if ((status || labels.length) && !project) return "Add ?project=<slug> when filtering by status or label";
  return { project, status: status as Status | undefined, labels };
}

export function matchesFilter(f: EventFilter, e: BoardEvent): boolean {
  if (f.project && !("project" in e && e.project === f.project)) return false;
  if (!f.status && !f.labels.length) return true;
  if (e.type !== "task" || e.archived) return false;
  // a task entering the status; for in_review also a review claim being let go
  if (f.status && !(e.status === f.status && (e.statusChanged || (f.status === "in_review" && e.reviewOpened)))) return false;
  return !f.labels.length || e.labels.some((l) => f.labels.includes(l));
}
