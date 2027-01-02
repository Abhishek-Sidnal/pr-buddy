import type { ReactNode } from "react";

/** Every icon is drawn on a 16-unit grid with one stroke width, so the set looks like one family. */
const PATHS = {
  brand: "M5 2.5H2.5v11H5 M11 2.5h2.5v11H11 M5.5 8.25l1.75 1.75L10.5 6.5",
  overview: "M2.5 2.5H7V7H2.5z M9 2.5h4.5V7H9z M2.5 9H7v4.5H2.5z M9 9h4.5v4.5H9z",
  repository: "M4 2.5h8.5v11H4a1.5 1.5 0 0 1 0-3h8.5 M4 2.5A1.5 1.5 0 0 0 2.5 4v8",
  history: "M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 0 0 0-11z M8 5v3l2 1.5",
  usage: "M2.5 13.5h11 M4.5 13.5V9 M8 13.5v-11 M11.5 13.5V6",
  settings: "M2.5 5h7 M12 5h1.5 M2.5 11H4 M6.5 11h7 M10.75 3.5v3 M5.25 9.5v3",
  service: "M1.5 8.5h3l1.75-5 3.5 9 1.75-4h3",
  privacy: "M8 2l5 2v4c0 3-2 5-5 6c-3-1-5-3-5-6V4z",
  search: "M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 0 0 0-9z M10.25 10.25l3.25 3.25",
  theme: "M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 0 0 0-11z M8 2.5v11",
  "sign-out": "M6.5 2.5h-4v11h4 M10.5 5l3 3l-3 3 M13.5 8h-7",
  chevron: "M6 3.5L10.5 8L6 12.5",
  check: "M3 8.5l3.25 3.25L13 5",
  comment: "M2.5 3h11v7.5H7.5l-3 2.5v-2.5h-2z",
  external: "M9.5 2.5h4v4 M13.5 2.5l-6 6 M11.5 9.5v4h-9v-9h4",
  copy: "M5.5 5.5h8v8h-8z M10.5 5.5v-3h-8v8h3",
} as const;

export type IconName = keyof typeof PATHS;

/**
 * A decorative icon. It is hidden from assistive technology: every icon in the dashboard sits
 * beside a text label that says the same thing.
 */
export function Icon(props: { readonly name: IconName }): ReactNode {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[props.name]} />
    </svg>
  );
}
