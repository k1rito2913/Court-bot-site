import { useNavigate } from "react-router-dom";
import { usePageTitle } from "../api/url-state";
import { Button } from "../components/ui";

// publicPage — страница без панели (адрес форм): вести «на главную» там некуда.
export default function NotFound({ inLayout = false, publicPage = false }: { inLayout?: boolean; publicPage?: boolean }) {
  usePageTitle("Страница не найдена");
  const navigate = useNavigate();
  return (
    <div className={`grid place-items-center py-8 px-4 ${inLayout ? "min-h-[70vh]" : "min-h-screen"}`}>
      <div className="w-[min(30rem,100%)] py-9 px-7 text-center border border-rule rounded-[14px] bg-panel">
        <div className="text-[3.5rem] font-bold leading-none tracking-[-.04em] text-faint tabular-nums" aria-hidden>
          404
        </div>
        <h1 className="mt-[.9rem] text-[1.25rem] font-semibold text-ink">Страница не найдена</h1>
        <p className="mt-2 text-muted leading-normal">
          {publicPage ? "Такой страницы нет. Проверьте адрес." : "Такой страницы нет. Проверьте адрес или вернитесь в панель."}
        </p>
        {!publicPage && (
          <div className="flex justify-center gap-2 mt-[1.4rem]">
            <Button variant="primary" onClick={() => navigate("/")}>
              На главную
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
