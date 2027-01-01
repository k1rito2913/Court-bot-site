import { NextResponse } from "next/server";
import favicon from "@court/ui/favicon.ico";

// Общий значок.
export function GET(request: Request) {
  const response = NextResponse.redirect(new URL(favicon.src, request.url), 308);
  response.headers.set("Cache-Control", "public, max-age=86400");
  return response;
}
