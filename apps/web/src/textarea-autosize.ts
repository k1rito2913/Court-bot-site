// Многострочные поля растут по тексту. В браузерах с field-sizing это делает CSS.
export function autosizeTextareas(): void {
  if (typeof CSS === "undefined" || CSS.supports("field-sizing", "content")) return;

  const fit = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  };

  document.addEventListener("input", (event) => {
    if (event.target instanceof HTMLTextAreaElement) fit(event.target);
  });

  // Поля, которые появились уже с текстом.
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        const fields = node instanceof HTMLTextAreaElement ? [node] : node.querySelectorAll("textarea");
        fields.forEach((el) => fit(el));
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
