import { ComponentType, type APIContainerComponent } from "discord.js";

export function componentText(container: APIContainerComponent): string {
  return container.components.flatMap((part) => {
    if (part.type === ComponentType.TextDisplay) return [part.content];
    if (part.type === ComponentType.Section) return part.components.map((text) => text.content);
    return [];
  }).join("\n");
}
