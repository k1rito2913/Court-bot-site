
"use client";

import { useViewer } from "@/components/ViewerProvider";

export default function CalendarLink() {
  const { viewer } = useViewer();
  const calendarUrl = viewer?.calendarUrl;

  if (!calendarUrl) return null;

  return (
    <a
      href={calendarUrl}
      className="link-muted mt-5 block text-center text-sm hover:underline"
    >
      Открыть судебный календарь →
    </a>
  );
}
