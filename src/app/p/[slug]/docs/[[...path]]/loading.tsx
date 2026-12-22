import { Skeleton } from "@/components/kb";

export default function DocsLoading() {
  return (
    <div aria-busy="true" aria-label="Loading doc" className="flex h-[calc(100dvh-var(--topbar-h))]">
      <div className="flex w-[260px] shrink-0 flex-col gap-1.5 border-r border-border p-3">
        <Skeleton className="mb-2 h-7" />
        {["w-2/3", "w-1/2", "w-4/5", "w-3/5", "w-2/5", "w-3/4"].map((w) => (
          <Skeleton key={w} className={`h-5 ${w}`} />
        ))}
      </div>
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3 px-8 pt-12">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-4/6" />
      </div>
      <div className="w-[340px] shrink-0 border-l border-border p-3">
        <Skeleton className="h-7 w-40" />
      </div>
    </div>
  );
}
