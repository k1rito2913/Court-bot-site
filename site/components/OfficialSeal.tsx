"use client";

import { honorableSealSrc } from "@/lib/roles";
import { sealAssetSrc } from "@/lib/document-styles";

type Props = {
  image?: string | null;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  gold?: boolean;
};

export default function OfficialSeal({
  image,
  title = "Court Seal",
  compact = false,
  gold = false,
}: Props) {
  const size = compact ? "h-24 w-24" : "h-32 w-32";
  const src = gold
    ? (image?.startsWith("/") || image?.startsWith("data:") ? image : honorableSealSrc())
    : sealAssetSrc(image);

  return (
    <div className="flex flex-col items-center">
      <div className={`rounded-[999px] ${gold ? "bg-[radial-gradient(circle_at_30%_25%,#fff1c4,#d4b056_42%,#8a6418_100%)] p-1 shadow-[0_0_0_3px_#7c5a16]" : compact ? "p-1" : "p-1.5"}`}>
        <img className={`${size} object-contain ${gold ? "rounded-[999px] bg-white" : ""}`} src={src} alt={title} />
      </div>
      {gold && <div className="mt-[.45rem] text-[#8a6418] text-[9px] font-extrabold tracking-[.18em] uppercase">Достопочтенный</div>}
    </div>
  );
}
