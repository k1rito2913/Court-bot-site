import type { ReactNode } from "react";

export function Example({ title, code, children, padded = true }: { title?: string; code?: string; children: ReactNode; padded?: boolean }) {
  return (
    <figure className="m-0 min-w-0">
      {title && <figcaption className="mb-2 text-[0.8125rem] font-medium text-muted">{title}</figcaption>}
      <div className={`min-w-0 rounded-[10px] border border-rule bg-canvas ${padded ? "p-5" : "overflow-hidden"}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
      </div>
      {code && <code className="mt-2 block font-mono text-[0.75rem] text-faint [overflow-wrap:anywhere]">{code}</code>}
    </figure>
  );
}

export function Examples({ children, columns = 2 }: { children: ReactNode; columns?: 1 | 2 | 3 }) {
  const grid = columns === 1 ? "" : columns === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3";
  return <div className={`grid gap-6 ${grid}`}>{children}</div>;
}

export function Variant({ code, children }: { code: string; children: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-1.5">
      {children}
      <code className="font-mono text-[0.7rem] text-faint">{code}</code>
    </div>
  );
}
