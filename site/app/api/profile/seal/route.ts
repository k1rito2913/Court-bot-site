import { getViewer } from "@/lib/access";
import { apiRoute } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { removeImage, uploadImage } from "@/lib/uploads";

export const dynamic = "force-dynamic";

// Печать.
async function audited(req: Request, action: "SITE_SEAL_UPLOADED" | "SITE_SEAL_RESET", run: () => Promise<Response>) {
  const limited = rateLimit(req, "upload", "seal");
  if (limited) return limited;
  const res = await run();
  if (res.ok) {
    const viewer = await getViewer();
    if (viewer) {
      await botAudit(viewer, {
        action,
        entity: "profile",
        entityId: viewer.userId,
        summary: action === "SITE_SEAL_UPLOADED" ? "Загружена персональная печать Достопочтенного" : "Возвращена стандартная печать",
      });
    }
  }
  return res;
}

export const POST = apiRoute((req) => audited(req, "SITE_SEAL_UPLOADED", () => uploadImage("seal", req)));
export const DELETE = apiRoute((req) => audited(req, "SITE_SEAL_RESET", () => removeImage("seal", req)));
