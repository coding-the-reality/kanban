"use client";

import { HardDriveDownload } from "lucide-react";
import { backupNowAction } from "@/app/actions";
import { Button, absTime, relTime } from "@/components/kb";
import { useAction } from "@/components/use-action";
import type { AppSettings } from "@/server/services/settings";

/** Last backup, the folder, and a manual trigger. Restore is a stop-copy-start, documented in the README. */
export function Backups({ settings, dir, keep }: { settings: AppSettings; dir: string; keep: number }) {
  const { run, pending } = useAction();
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-1.5 text-body-sm">
        <dt className="text-fg-tertiary">Last backup</dt>
        <dd className="text-fg-primary">
          {settings.lastBackupAt ? (
            <time dateTime={new Date(settings.lastBackupAt).toISOString()} title={absTime(settings.lastBackupAt)}>
              {relTime(settings.lastBackupAt)} · <span className="font-mono text-[11px] text-fg-secondary">{settings.lastBackupFile}</span>
            </time>
          ) : (
            "Never"
          )}
        </dd>
        <dt className="text-fg-tertiary">Folder</dt>
        <dd className="font-mono text-[11px] break-all text-fg-secondary">{dir}</dd>
        <dt className="text-fg-tertiary">Kept</dt>
        <dd className="text-fg-secondary">The newest {keep}; one is taken at every start.</dd>
      </dl>
      {settings.lastBackupError && (
        <p role="alert" className="text-body-sm text-danger">
          The last backup failed: {settings.lastBackupError}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button busy={pending} onClick={() => run(backupNowAction, "Backup written")}>
          <HardDriveDownload strokeWidth={1.5} />
          Back up now
        </Button>
        <p className="text-meta text-fg-tertiary">To restore, stop the board and copy a backup over the database. See README → Restore.</p>
      </div>
    </div>
  );
}
