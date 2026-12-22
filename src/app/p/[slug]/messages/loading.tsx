import { Skeleton } from "@/components/kb";

export default function MessagesLoading() {
  return (
    <div aria-busy="true" aria-label="Loading messages" className="flex flex-col">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="ml-3 h-6 w-56" />
      </div>
      <div className="flex max-w-[860px] flex-col gap-2 px-6 pt-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[56px] rounded-lg" />
        ))}
      </div>
    </div>
  );
}
