// Enter на закрытом select не отправляет форму.
export function guardSelectEnter(): void {
  if (typeof CSS === "undefined" || !CSS.supports("appearance: base-select")) return;
  document.addEventListener(
    "keydown",
    (event) => {
      const target = event.target;
      if (event.key !== "Enter" || !(target instanceof HTMLSelectElement) || target.multiple) return;
      try {
        if (!target.matches(":open")) event.preventDefault();
      } catch {
        // Нет base-select.
      }
    },
    true,
  );
}
