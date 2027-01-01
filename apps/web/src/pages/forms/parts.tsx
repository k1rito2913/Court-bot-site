import { Field } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useAppSettings } from "../../components/Watermark";
import { formsBase, publicFormUrl, slugInput } from "./model";

const withoutProtocol = (url: string): string => url.replace(/^https?:\/\//, "");

// Контурный значок 24×24, как в меню и строках интеграций.
export function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg className="shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export const ICONS = {
  form: "M9 4H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M9 2h6v4H9zM9 12h6M9 16h4",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  check: "M5 12.5l4.5 4.5L19 7.5",
  open: "M14 4h6v6M20 4l-9 9M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6",
  back: "M15 18l-6-6 6-6",
  duplicate: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16v-4M12 8h.01",
  image: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l4.5-4.5L13 16l3-3 4 4M9 9h.01",
  user: "M19 21v-1a5 5 0 0 0-5-5h-4a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
} as const;

export const FormIcon = () => <Icon d={ICONS.form} size={18} />;

// Публичная ссылка для копирования.
export function CopyLink({ slug }: { slug: string }) {
  const { notify } = useToast();
  const url = publicFormUrl(slug, useAppSettings().data?.formsUrl);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      notify("Ссылка скопирована");
    } catch {
      notify("Не удалось скопировать ссылку — выделите её и скопируйте вручную", "error");
    }
  };

  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="caption">
        Публичная ссылка
      </span>

      <span className="inline-flex max-w-full items-stretch overflow-hidden rounded-lg border border-rule bg-inset text-[.8125rem]">
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-ink transition-colors hover:bg-elevated"
          onClick={() => void copy()}
        >
          <span className="text-faint">
            <Icon d={ICONS.link} size={14} />
          </span>

          <span className="truncate">{withoutProtocol(url)}</span>
        </button>
      </span>
    </div>
  );
}

// Адрес публичной страницы: неизменяемое начало и своя часть.
export function SlugField({ value, error, onChange }: { value: string; error?: string | null; onChange: (slug: string) => void }) {
  const base = formsBase(useAppSettings().data?.formsUrl);
  return (
    <Field label="Адрес" hint={error ?? "По нему можно будет заполнить форму"}>
      <div className="flex min-w-0 items-stretch">
        <span className="flex shrink-0 items-center rounded-l-lg border border-r-0 border-rule bg-inset px-3 text-[.875rem] text-faint max-[480px]:hidden">
          {withoutProtocol(base)}/
        </span>
        <input
          className="min-w-0 flex-1 rounded-l-none! max-[480px]:rounded-l-lg!"
          aria-label="Адрес формы"
          aria-invalid={Boolean(error)}
          spellCheck={false}
          autoComplete="off"
          placeholder="zayavka"
          value={value}
          onChange={(e) => onChange(slugInput(e.target.value))}
        />
      </div>
    </Field>
  );
}
