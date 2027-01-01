"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="page-shell">
      <div className={`card mx-auto max-w-lg p-8 text-center`}>
        <h1 className="page-title">Сбой страницы</h1>
        <p className="page-description mx-auto">Обновите страницу или вернитесь к обращениям.</p>
        <div className="mt-6 flex justify-center gap-2">
          <button className="btn btn-primary" onClick={() => reset()}>Повторить</button>
          <Link className="btn btn-secondary" href="/cases">К обращениям</Link>
        </div>
      </div>
    </main>
  );
}
