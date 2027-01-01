import type { ContainerBuilder } from "discord.js";
import { cardLayout } from "./layout";

export const BOARD_LIMITS = { charsPerMessage: 4000, componentsPerMessage: 40 } as const;

export function buildBoard(
  title: string,
  groups: { heading: string; lines: string[] }[],
  overflow: (count: number) => string,
  options: { separateGroups?: boolean } = {},
): ContainerBuilder {
  const header = `## ${title}`;
  // Оставляем место для контейнера, заголовка, разделителя и возможного подвала.
  const maxBlocks = options.separateGroups ? BOARD_LIMITS.componentsPerMessage - 4 : 1;
  const blocks: string[] = [];
  let available = BOARD_LIMITS.charsPerMessage - header.length;
  let footer = "";
  for (const [index, { heading, lines }] of groups.entries()) {
    const remaining = groups.length - index - 1;
    const reserve = remaining ? `-# ${overflow(remaining)}`.length : 0;
    const merge = blocks.length === maxBlocks;
    const gap = !merge ? "" : options.separateGroups || !groups[index - 1]!.lines.length ? "\n" : "\n\n";
    const label = `${gap}**${heading.slice(0, 256)}**`;
    const room = available - reserve - label.length;
    if (room < 0) {
      footer = overflow(remaining + 1);
      break;
    }
    // Обрезаем только между целыми строками, чтобы сохранить ссылки и упоминания.
    let body = lines.join("\n");
    const limit = Math.min(1024, room - 1);
    if (body && body.length > limit) {
      const cut = body.lastIndexOf("\n", limit - 4);
      if (cut <= 0 && limit < 1024) {
        footer = overflow(remaining + 1);
        break;
      }
      body = cut > 0 ? `${body.slice(0, cut)}\n• …` : "• …";
    }
    const block = body ? `${label}\n${body}` : label;
    if (merge) blocks[blocks.length - 1] += block;
    else blocks.push(block);
    available -= block.length;
  }
  return cardLayout({ color: 0x5865f2, header, body: blocks, footer });
}
