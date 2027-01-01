import type { ReactNode } from "react";

// Строка интеграции: значок слева, заголовок, пояснение и содержимое.
export function IntegrationSection({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <section className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 px-5 py-6 [&+&]:border-t [&+&]:border-rule max-[640px]:px-4">
      <span className="mt-0.5 text-faint" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="m-0 text-[.9375rem] font-semibold text-ink">{title}</h3>
        {description && <p className="caption mt-1">{description}</p>}
        {children && <div className="mt-4">{children}</div>}
      </div>
    </section>
  );
}

// Контурный значок 22×22 для строк интеграций.
export function IntegrationIcon({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
