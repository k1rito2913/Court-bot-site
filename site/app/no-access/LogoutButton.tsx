"use client";

import { useRouter } from "next/navigation";

export default function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        router.replace("/auth/login");
        router.refresh();
      }}
    >
      Выйти
    </button>
  );
}
