import { applyClaimAccrual as applyShared, type StatusTransition } from "@court/db";
import type { AppContext } from "./context";

export type { StatusTransition };

// Начисление за иск.
export async function applyClaimAccrual(ctx: AppContext, transition: StatusTransition): Promise<void> {
  await applyShared(ctx.prisma, ctx.logger, transition, "panel");
}
