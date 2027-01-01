import { execFileSync } from "node:child_process";

// UTF-8 в консоли Windows.
export function useUtf8Console(): void {
  if (process.platform !== "win32") return;

  try {
    execFileSync("chcp.com", ["65001"], { stdio: "ignore" });
  } catch {
    // Не критично.
  }
}
