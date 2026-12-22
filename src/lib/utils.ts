import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Teach tailwind-merge the pack's custom scales so `text-body` (size) and `text-fg-primary` (color) don't cancel out.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["h1", "title", "stat", "h2", "label", "body-lg", "body", "body-medium", "body-sm", "label-sm", "meta", "eyebrow"],
      shadow: ["pop", "avatar-ring"],
      radius: ["base"],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
