// Запуск загрузки после эффекта.
export function runAfterEffect(task: () => unknown): () => void {
  let active = true;
  queueMicrotask(() => {
    if (active) void task();
  });
  return () => {
    active = false;
  };
}
