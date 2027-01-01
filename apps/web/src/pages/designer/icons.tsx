import type { LayoutKind } from "@court/core/sheet-layout";

// Значки редактора шаблонов.
export const ICONS = {
  layers: "m12 3 9 5-9 5-9-5zM3 13l9 5 9-5",
  plus: "M12 5v14M5 12h14",
  params: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4",
  back: "M19 12H5M12 19l-7-7 7-7",
  document: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  show: "M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  hide: "M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.3M6.6 6.6A18 18 0 0 0 2 12s3 8 10 8a10 10 0 0 0 5.4-1.6M2 2l20 20M9.9 9.9a3 3 0 0 0 4.2 4.2",
  lock: "M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z",
  unlock: "M7 11V7a5 5 0 0 1 9.9-1M5 11h14v10H5z",
  fit: "M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M12 12h.01",
  zoomIn: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3M11 8v6M8 11h6",
  zoomOut: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3M8 11h6",
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6",
  image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M8.5 9h.01",
  display: "M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  text: "M4 7V4h16v3M9 20h6M12 4v16",
  signature: "M3 17c3-6 5-9 6-8s-2 7 0 7 3-4 5-4 1 3 3 3 2-1 4-1M3 21h18",
  heading: "M4 6h10M4 12h16M4 18h7",
  paragraph: "M13 4v16M17 4v16M19 4H9.5a4.5 4.5 0 0 0 0 9H13",
  spacing: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h4a3 3 0 0 1 3 3v4",
  look: "M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3 3h-2a2 2 0 0 0-1.5 3.3c.6.7.3 2.7-2.5 2.7zM7.5 12h.01M9.5 8h.01M14.5 8h.01",
  border: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3",
  alignLeft: "M21 6H3M15 12H3M17 18H3",
  alignCenter: "M21 6H3M17 12H7M19 18H5",
  alignRight: "M21 6H3M21 12H9M21 18H7",
  alignJustify: "M3 6h18M3 12h18M3 18h18",
} as const;

export const KIND_ICONS: Record<LayoutKind, string> = {
  text: "M4 7V4h16v3M9 20h6M12 4v16",
  image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M8.5 9h.01",
  shape: "M3 3h10v10H3zM16 21a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  seal: "M5 21h14M6 17h12v-2a3 3 0 0 0-3-3h-1V9a3 3 0 1 0-4 0v3H9a3 3 0 0 0-3 3z",
  signature: "M3 17c3-6 5-9 6-8s-2 7 0 7 3-4 5-4 1 3 3 3 2-1 4-1M3 21h18",
  date: "M4 5h16v16H4zM4 10h16M8 3v4M16 3v4",
  spacer: "M4 4h16M4 20h16M12 8v8M9 10.5 12 8l3 2.5M9 13.5l3 2.5 3-2.5",
  state: "M4 7V4h16v3M9 20h6M12 4v16",
  title: "M4 7V4h16v3M9 20h6M12 4v16",
  meta: "M4 7V4h16v3M9 20h6M12 4v16",
  body: "M3 6h18M3 12h18M3 18h12",
  signers: "M3 17c3-6 5-9 6-8s-2 7 0 7 3-4 5-4 1 3 3 3 2-1 4-1M3 21h18",
};

export const Icon = ({ d, size = 15 }: { d: string; size?: number }) => (
  <svg className="shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
