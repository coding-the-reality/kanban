import { Skeleton } from "@/components/kb";

export default function QaLoading() {
  return (
    <div aria-busy="true" aria-label="Loading QA" className="flex flex-col">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <Skeleton className="h-5 w-28" />
      </div>
      <div className="flex max-w-[980px] flex-col gap-3 px-6 pt-2">
        <Skeleton className="h-[84px] rounded-lg" />
        <Skeleton className="h-[200px] rounded-lg" />
      </div>
    </div>
  );
}
