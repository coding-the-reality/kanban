import { Skeleton } from "@/components/kb";

export default function SettingsLoading() {
  return (
    <div aria-busy="true" aria-label="Loading settings" className="flex flex-col">
      <div className="flex h-[48px] items-center px-6">
        <Skeleton className="h-5 w-20" />
      </div>
      <div className="flex max-w-[760px] flex-col gap-3 px-6 pt-2">
        <Skeleton className="h-4 w-32" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[30px] rounded-sm" />
        ))}
        <Skeleton className="mt-4 h-4 w-24" />
        <Skeleton className="h-[88px] rounded-lg" />
      </div>
    </div>
  );
}
