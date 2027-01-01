"use client";

export function Loading({ label = "Загрузка…" }: { label?: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="state-spinner" aria-hidden />
      <span className="state-text">{label}</span>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state state-error" role="alert">
      <div className="state-title">Не удалось загрузить данные</div>
      <p className="state-text">{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary mt-3" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="state">
      <div className="state-title">{title}</div>
      {hint && <p className="state-text">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

// Состояния списка.
export function AsyncState({
  loading,
  error,
  empty,
  emptyTitle,
  emptyHint,
  emptyAction,
  onRetry,
  loadingLabel,
  children,
}: {
  loading: boolean;
  error: string;
  empty: boolean;
  emptyTitle: string;
  emptyHint?: string;
  emptyAction?: React.ReactNode;
  onRetry?: () => void;
  loadingLabel?: string;
  children: React.ReactNode;
}) {
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  if (loading) return <Loading label={loadingLabel} />;
  if (empty) return <EmptyState title={emptyTitle} hint={emptyHint} action={emptyAction} />;
  return <>{children}</>;
}
