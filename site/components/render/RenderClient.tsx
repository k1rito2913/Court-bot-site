"use client";

import dynamic from "next/dynamic";

// Только в браузере из-за CSP.
export const RenderDocumentClient = dynamic(() => import("./RenderSheets").then((m) => m.RenderDocument), { ssr: false });
export const RenderWarrantClient = dynamic(() => import("./RenderSheets").then((m) => m.RenderWarrant), { ssr: false });
