const CDN_AVATAR = /^https:\/\/cdn\.discordapp\.com\/avatars\/(\d{17,20})\//;

// Запасной адрес аватара.
export function avatarFallback(src: string): string | null {
  const id = CDN_AVATAR.exec(src)?.[1];
  return id ? `/api/avatars/${id}` : null;
}

export function retryAvatar(event: { currentTarget: HTMLImageElement }): void {
  const img = event.currentTarget;
  const next = avatarFallback(img.src);
  if (next) img.src = next;
}
