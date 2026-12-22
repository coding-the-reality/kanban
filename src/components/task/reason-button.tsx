"use client";

import * as React from "react";
import { Textarea } from "@/components/form";
import { Button, type ButtonProps } from "@/components/kb";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** A button that asks for a short reason in a popover before running (release, block, request changes). */
export function ReasonButton({
  label,
  confirm,
  placeholder,
  required = true,
  onSubmit,
  icon,
  variant = "secondary",
}: {
  label: string;
  confirm: string;
  placeholder: string;
  required?: boolean;
  onSubmit: (reason: string) => Promise<boolean>;
  icon?: React.ReactNode;
  variant?: ButtonProps["variant"];
}) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await onSubmit(text.trim());
    setBusy(false);
    if (ok) {
      setOpen(false);
      setText("");
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={variant}>
          {icon}
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px]">
        <form onSubmit={submit} className="flex flex-col gap-2">
          <Textarea
            autoFocus
            aria-label={label}
            required={required}
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" variant={variant === "danger" ? "danger" : "secondary"} busy={busy}>
              {confirm}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
