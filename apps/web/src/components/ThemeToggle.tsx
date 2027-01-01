import { MoonIcon, SunIcon } from "@court/ui/icons";
import { useTheme, type Theme } from "../theme";

const OPTIONS: { value: Theme; label: string; Icon: typeof SunIcon }[] = [
  { value: "light", label: "Светлая тема", Icon: SunIcon },
  { value: "dark", label: "Тёмная тема", Icon: MoonIcon },
];

// Переключатель темы.
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  return (
    <div className="theme-toggle" role="group" aria-label="Тема оформления">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={theme === value}
          aria-label={label}
          title={label}
          className="theme-toggle-option"
          onClick={() => setTheme(value)}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}
