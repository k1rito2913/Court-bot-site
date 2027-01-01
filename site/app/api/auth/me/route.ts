import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { apiRoute } from "@/lib/api";
import { toSessionUser } from "@/lib/session-user";

export const dynamic = "force-dynamic";

async function handleGET() {
  const g = await guardApi("user");
  if (g.response) return g.response;
  return NextResponse.json(toSessionUser(g.viewer));
}

export const GET = apiRoute(handleGET);
