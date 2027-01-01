"use client";

import { MoonIcon, SunIcon } from "@court/ui/icons";
import { useTheme } from "@/components/ThemeProvider";

const OPTIONS = [
  { value: "light", label: "Светлая тема", Icon: SunIcon },
  { value: "dark", label: "Тёмная тема", Icon: MoonIcon },
] as const;

// Переключатель темы.
export default function ThemeToggle() {
  const { theme, setTheme } = useTheme();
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
