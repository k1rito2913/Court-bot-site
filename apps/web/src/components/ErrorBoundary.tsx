import { Component, type ErrorInfo, type ReactNode } from "react";
import { api } from "../api/client";
import { Button } from "./ui";

// Перехват ошибок рендера.
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Сбой интерфейса", error, info.componentStack);

    void api
      .post("/api/logs/client", {
        message: error.message,
        componentStack: info.componentStack ?? undefined,
        url: window.location.pathname,
      })
      .catch(() => undefined);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="mx-auto max-w-xl px-4 py-[12vh]">
        <div className="state state-error" role="alert">
          <div className="state-title">Страница не отобразилась</div>
          <p className="state-text">{error.message}</p>
        </div>
        <p className="mt-3 text-muted">
          Данные не потеряны. Откройте раздел заново; если ошибка повторяется,
          покажите это сообщение администратору.
        </p>
        <div className="mt-4">
          {/* После исключения только полная перезагрузка. */}
          <Button variant="primary" onClick={() => window.location.reload()}>
            Обновить страницу
          </Button>
        </div>
      </div>
    );
  }
}
