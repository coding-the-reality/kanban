import { Skeleton } from "@/components/kb";

export default function ListLoading() {
  return (
    <div aria-busy="true" aria-label="Loading list" className="flex flex-col">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <Skeleton className="h-5 w-12" />
        <Skeleton className="ml-3 h-6 w-64" />
      </div>
      <div className="flex flex-col gap-1 px-6 pt-2">
        <Skeleton className="h-8" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
    </div>
  );
}
