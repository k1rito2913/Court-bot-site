import { formatJudgeSignature } from "@/lib/signature";

const SIGNATURE = "inline-block max-w-full font-normal leading-[1.15] tracking-[0.01em] font-['Marck_Script','Segoe_Script','Brush_Script_MT',cursive] wrap-anywhere";

// Рукописная подпись.
export default function JudgeSignature({ name, className = "" }: { name?: string | null; className?: string }) {
  const text = formatJudgeSignature(name);
  if (!text) return <span className={`${SIGNATURE} text-[#cbd5e1] ${className}`}>подпись</span>;
  return (
    <span className={`${SIGNATURE} text-[#1b2f55] ${className}`} title={`Подпись: ${text}`}>
      {text}
    </span>
  );
}
