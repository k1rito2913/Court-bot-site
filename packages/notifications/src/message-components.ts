import {
  ComponentType, MessageFlags, TextDisplayBuilder, escapeMarkdown, hyperlink,
  type APIContainerComponent, type APIEmbed, type APIMessageTopLevelComponent, type APITextDisplayComponent,
  type ContainerBuilder,
} from "discord.js";

type Component = APIMessageTopLevelComponent;
type ExistingMessage = { content?: string | null; embeds?: APIEmbed[]; components?: Component[]; flags?: number };

// В карточках встречаются участники дела и ответы пользователей. Уведомлять
// можно только тех, кого раньше упоминали в тексте перед карточкой.
function mentionsForLead(lead: string) {
  const users = new Set<string>();
  const roles = new Set<string>();
  for (const [, kind, id] of lead.matchAll(/<@([&!]?)(\d{17,20})>/g)) {
    if (id) (kind === "&" ? roles : users).add(id);
  }
  return { parse: [], users: [...users].slice(0, 100), roles: [...roles].slice(0, 100) };
}

// 4000 символов — общий бюджет всех Text Display, включая строку уведомления.
// При обновлении второй карточки сохраняем первую и сокращаем длинные блоки.
function fitText(components: Component[]) {
  const texts: APITextDisplayComponent[] = [];
  for (const part of components) {
    if (part.type === ComponentType.TextDisplay) texts.push(part);
    if (part.type === ComponentType.Container) {
      for (const child of part.components) {
        if (child.type === ComponentType.TextDisplay) texts.push(child);
        if (child.type === ComponentType.Section) texts.push(...child.components);
      }
    }
  }
  let remaining = 4000;
  for (const [i, text] of texts.sort((a, b) => a.content.length - b.content.length).entries()) {
    const limit = Math.floor(remaining / (texts.length - i));
    if (text.content.length > limit) {
      text.content = text.content.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
    }
    remaining -= text.content.length;
  }
}

export function cardComponents(cards: ContainerBuilder | ContainerBuilder[], lead = "", actions: Component[] = []) {
  const components: Component[] = (Array.isArray(cards) ? cards : [cards]).map((card) => card.toJSON());
  if (lead.trim()) components.unshift(new TextDisplayBuilder().setContent(lead.slice(0, 2000)).toJSON());
  return [...components, ...actions];
}

export function componentMessage(cards: ContainerBuilder | ContainerBuilder[], lead = "", actions: Component[] = []) {
  const components = cardComponents(cards, lead, actions);
  fitText(components);
  return { flags: MessageFlags.IsComponentsV2, components, allowed_mentions: mentionsForLead(lead.slice(0, 2000)) };
}

// Discord требует явно очистить прежние поля при переводе опубликованного сообщения на V2.
export function componentEdit(components: Component[], webhook = false) {
  fitText(components);
  return { flags: MessageFlags.IsComponentsV2, components, content: null, embeds: webhook ? null : [], allowed_mentions: { parse: [] } };
}

// В V2 заголовок-ссылка размечается вручную, в названии темы могут быть скобки.
export function cardLink(title: string, url: string): string {
  const label = escapeMarkdown(title).replace(/[[\]]/g, "\\$&");
  return hyperlink(label, url);
}

// Старые карточки могут остаться в Discord и в сохранённых копиях до первого обновления.
function legacyCard(embed: APIEmbed): APIContainerComponent {
  const title = embed.title && (embed.url ? cardLink(embed.title, embed.url) : escapeMarkdown(embed.title));
  const content = [
    embed.author?.name,
    title && `## ${title}`,
    embed.description,
    ...(embed.fields ?? []).map(({ name, value }) => `**${name}**\n${value}`),
    embed.footer?.text,
    embed.timestamp && `<t:${Math.floor(Date.parse(embed.timestamp) / 1000)}:F>`,
  ].filter(Boolean).join("\n");
  const components: APIContainerComponent["components"] = [];
  if (content) components.push({ type: ComponentType.TextDisplay, content });
  if (embed.image) components.push({ type: ComponentType.MediaGallery, items: [{ media: { url: embed.image.url } }] });
  return { type: ComponentType.Container, accent_color: embed.color, components };
}

export function existingComponents(message: ExistingMessage): Component[] {
  if ((message.flags ?? 0) & MessageFlags.IsComponentsV2) return message.components ?? [];
  const components: Component[] = [];
  if (message.content) components.push({ type: ComponentType.TextDisplay, content: message.content });
  for (const embed of message.embeds ?? []) {
    if (embed.type && embed.type !== "rich") continue;
    const card = legacyCard(embed);
    if (card.components.length) components.push(card);
  }
  return [...components, ...(message.components ?? [])];
}

export function restoreComponents(message: ExistingMessage) {
  const components = existingComponents(message);
  fitText(components);
  return { components, flags: MessageFlags.IsComponentsV2, allowed_mentions: mentionsForLead(message.content ?? "") };
}
