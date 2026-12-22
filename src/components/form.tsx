import * as React from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-sm border border-border bg-canvas px-2 text-body text-fg-primary transition-colors duration-[140ms] placeholder:text-fg-tertiary hover:border-border-strong focus-visible:border-border-strong aria-invalid:border-danger";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(control, "h-[30px]", className)} {...props} />;
});

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(control, "min-h-[72px] py-1.5 leading-[1.5]", className)} {...props} />;
});

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...props }, ref) {
  return <select ref={ref} className={cn(control, "h-[30px] pr-6", className)} {...props} />;
});

/** Label 12px secondary, help 12px tertiary, error 12px danger (DESIGN.md §7 Input). */
export function Field({ label, help, error, children, htmlFor }: { label: string; help?: React.ReactNode; error?: string | null; children: React.ReactNode; htmlFor: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-fg-secondary">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-[12px] text-danger">
          {error}
        </p>
      ) : help ? (
        <p className="text-[12px] text-fg-tertiary">{help}</p>
      ) : null}
    </div>
  );
}
