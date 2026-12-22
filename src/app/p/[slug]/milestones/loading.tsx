import { Skeleton } from "@/components/kb";

export default function MilestonesLoading() {
  return (
    <div aria-busy="true" aria-label="Loading milestones" className="flex flex-col">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <Skeleton className="h-5 w-28" />
      </div>
      <div className="flex max-w-[860px] flex-col gap-2 px-6 pt-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[112px] rounded-lg" />
        ))}
      </div>
    </div>
  );
}
