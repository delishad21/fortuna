import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The app's own font sizes (globals.css), so text-figure-xl and text-red don't
// count as two text colours and drop one another.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["figure-xl", "figure", "label", "heading-1", "heading-2", "heading-3", "heading-4", "heading-5", "heading-6"] }],
      shadow: [{ shadow: ["card", "card-1", "card-2", "dropdown"] }],
    },
  },
});
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
