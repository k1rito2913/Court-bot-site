import { ContainerBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from "discord.js";

type CardLayout = {
  color: number;
  header?: string;
  body?: string | string[];
  footer?: string;
  dividerBeforeFooter?: boolean;
};

const text = (value: string) => new TextDisplayBuilder().setContent(value);

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

export function cardLayout({ color, header, body, footer, dividerBeforeFooter }: CardLayout): ContainerBuilder {
  const card = new ContainerBuilder().setAccentColor(color);
  const blocks = (Array.isArray(body) ? body : [body]).filter((value): value is string => !!value);
  if (header) {
    card.addTextDisplayComponents(text(header));
    if (blocks.length) card.addSeparatorComponents(divider());
  }
  if (blocks.length) card.addTextDisplayComponents(...blocks.map(text));
  if (footer) {
    if (dividerBeforeFooter) card.addSeparatorComponents(divider());
    card.addTextDisplayComponents(text(`-# ${footer}`));
  }
  return card;
}
