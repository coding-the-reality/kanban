// Child process for the claim race test: waits for a shared start time, then claims as fast as it can.
import { openDb, setDb } from "@/server/db/client";
import { projectBySlug } from "@/server/services/projects";
import { claimNext } from "@/server/services/workflow";

const [dbFile, slug, agent, startAt, count] = process.argv.slice(2);
setDb(openDb(dbFile!));
const p = projectBySlug(slug!);
while (Date.now() < Number(startAt)) {
  // spin so both processes start claiming in the same millisecond
}
const keys: (string | null)[] = [];
for (let i = 0; i < Number(count); i++) keys.push(claimNext(p, agent!).task?.key ?? null);
process.stdout.write(JSON.stringify(keys));
