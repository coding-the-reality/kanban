import { Skeleton } from "@/components/kb";

export default function DecisionsLoading() {
  return (
    <div aria-busy="true" aria-label="Loading decisions" className="flex flex-col">
      <div className="flex h-[48px] items-center gap-3 px-6">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-7 w-[260px]" />
      </div>
      <div className="flex max-w-[1100px] flex-col gap-1 px-6">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="h-8" />
        ))}
      </div>
    </div>
  );
}
