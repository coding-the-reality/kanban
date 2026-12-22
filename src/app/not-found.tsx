import Link from "next/link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/kb";

export default function NotFound() {
  return (
    <main className="px-[38px] pt-6">
      <EmptyState
        icon={SearchX}
        title="Not found"
        action={
          <Link href="/" className="inline-flex h-[30px] items-center rounded-sm border border-border-strong bg-canvas px-3 text-body-medium text-fg-primary transition-colors duration-[140ms] hover:bg-surface-1">
            Go to your last project
          </Link>
        }
      >
        That project or task doesn&apos;t exist, or it belongs to another project.
      </EmptyState>
    </main>
  );
}
