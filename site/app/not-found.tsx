import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Страница не найдена" };

// 404.
export default function NotFound() {
  return (
    <main className="grid place-items-center min-h-[calc(100vh-8rem)] py-8 px-4">
      <div className="w-[min(30rem,100%)] py-9 px-7 text-center border border-rule rounded-[14px] bg-panel shadow-panel">
        <div className="text-[3.5rem] font-extrabold leading-none tracking-[-.04em] text-accent opacity-[.55] tabular-nums" aria-hidden>
          404
        </div>
        <h1 className="mt-[.9rem] mx-0 mb-0 text-[1.25rem] font-bold text-ink">Страница не найдена</h1>
        <p className="mt-2 mx-0 mb-0 text-muted leading-normal">Такой страницы нет. Проверьте адрес или вернитесь на главную.</p>
        <div className="flex flex-wrap justify-center gap-2 mt-[1.4rem]">
          <Link href="/" className="btn btn-primary">
            На главную
          </Link>
        </div>
      </div>
    </main>
  );
}
