import { Skeleton } from "@/components/kb";

export default function BoardLoading() {
  return (
    <div aria-busy="true" aria-label="Loading board" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="ml-3 h-6 w-24" />
        <Skeleton className="h-6 w-20" />
        <Skeleton className="ml-auto h-[30px] w-28" />
      </div>
      <div className="flex gap-3 px-6">
        {[3, 2, 4, 1, 2].map((n, i) => (
          <div key={i} className="flex w-[284px] shrink-0 flex-col gap-2 rounded-[10px] bg-surface-muted p-2">
            <Skeleton className="m-1 h-4 w-24" />
            {Array.from({ length: n }, (_, j) => (
              <Skeleton key={j} className="h-[84px] rounded-base" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
