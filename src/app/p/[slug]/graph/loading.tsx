import { Skeleton } from "@/components/kb";

export default function GraphLoading() {
  return (
    <div aria-busy="true" aria-label="Loading graph" className="flex flex-1 flex-col">
      <div className="flex flex-col gap-3 px-6 pt-4 pb-3">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-7 w-96" />
        <Skeleton className="h-9 w-[560px]" />
      </div>
      <Skeleton className="flex-1 rounded-none" />
    </div>
  );
}
