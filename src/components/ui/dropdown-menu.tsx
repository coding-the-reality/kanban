"use client";

import * as React from "react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { DropdownMenu as M } from "radix-ui";
import { cn } from "@/lib/utils";

const DropdownMenu = M.Root;
const DropdownMenuTrigger = M.Trigger;
const DropdownMenuGroup = M.Group;
const DropdownMenuSub = M.Sub;
const DropdownMenuRadioGroup = M.RadioGroup;

const item =
  "relative flex h-[30px] cursor-pointer items-center gap-2 rounded-md px-2 text-body text-fg-secondary outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-1 data-[highlighted]:text-fg-primary [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-fg-tertiary";

function DropdownMenuContent({ className, sideOffset = 6, align = "start", ...props }: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={sideOffset}
        align={align}
        className={cn("z-70 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[200px] animate-pop overflow-y-auto rounded-lg bg-canvas p-1 elev-pop", className)}
        {...props}
      />
    </M.Portal>
  );
}

function DropdownMenuItem({ className, ...props }: React.ComponentProps<typeof M.Item>) {
  return <M.Item className={cn(item, className)} {...props} />;
}

function DropdownMenuCheckboxItem({ className, children, ...props }: React.ComponentProps<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem className={cn(item, "pr-7", className)} {...props}>
      {children}
      <M.ItemIndicator className="absolute right-2">
        <CheckIcon strokeWidth={1.5} />
      </M.ItemIndicator>
    </M.CheckboxItem>
  );
}

function DropdownMenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof M.RadioItem>) {
  return (
    <M.RadioItem className={cn(item, "pr-7", className)} {...props}>
      {children}
      <M.ItemIndicator className="absolute right-2">
        <CheckIcon strokeWidth={1.5} />
      </M.ItemIndicator>
    </M.RadioItem>
  );
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof M.Label>) {
  return <M.Label className={cn("px-2 pt-2 pb-1 text-eyebrow text-fg-tertiary uppercase", className)} {...props} />;
}

function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof M.Separator>) {
  return <M.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"kbd">) {
  return <kbd className={cn("ml-auto rounded-xs border border-border bg-canvas px-1 font-mono text-[11px] text-fg-secondary", className)} {...props} />;
}

function DropdownMenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof M.SubTrigger>) {
  return (
    <M.SubTrigger className={cn(item, "data-[state=open]:bg-surface-1", className)} {...props}>
      {children}
      <ChevronRightIcon className="ml-auto" strokeWidth={1.5} />
    </M.SubTrigger>
  );
}

function DropdownMenuSubContent({ className, ...props }: React.ComponentProps<typeof M.SubContent>) {
  return (
    <M.Portal>
      <M.SubContent className={cn("z-70 min-w-[180px] animate-pop rounded-lg bg-canvas p-1 elev-pop", className)} {...props} />
    </M.Portal>
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
