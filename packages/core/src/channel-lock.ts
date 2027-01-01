// Запрет перемещения каналов.
export type ChannelLockSettings = { channelMoveLock: boolean; lockedCategoryIds: string[] };

export type ChannelMove = {
  channelId: string;
  beforeParentId: string | null;
  afterParentId: string | null;
  beforePosition: number;
  afterPosition: number;
};

export function shouldRestoreChannel(settings: ChannelLockSettings, move: ChannelMove): boolean {
  if (!settings.channelMoveLock || settings.lockedCategoryIds.length === 0) return false;
  if (move.beforeParentId === move.afterParentId && move.beforePosition === move.afterPosition) return false;
  const locked = new Set(settings.lockedCategoryIds);
  return [move.beforeParentId, move.afterParentId, move.channelId].some((id) => Boolean(id) && locked.has(id as string));
}

export type ChannelSnapshot = { id: string; parentId: string | null; position: number; group: string };

export type ChannelChange = ChannelMove & { group: string };

type Place = { parentId: string | null; position: number };

// Какие каналы вернуть.
export function channelsToRestore(settings: ChannelLockSettings, changes: ChannelChange[], current: ChannelSnapshot[]): string[] {
  if (!settings.channelMoveLock || settings.lockedCategoryIds.length === 0 || changes.length === 0) return [];
  const locked = new Set(settings.lockedCategoryIds);

  const after = new Map<string, ChannelSnapshot>(current.map((c) => [c.id, c]));
  const before = new Map<string, ChannelSnapshot>(after);
  for (const change of changes) {
    after.set(change.channelId, { id: change.channelId, parentId: change.afterParentId, position: change.afterPosition, group: change.group });
    before.set(change.channelId, { id: change.channelId, parentId: change.beforeParentId, position: change.beforePosition, group: change.group });
  }

  const listKey = (c: { group: string; parentId: string | null }) => (c.group === "category" ? "category" : `${c.group}:${c.parentId ?? "root"}`);
  const order = (map: Map<string, ChannelSnapshot>, key: string) =>
    [...map.values()]
      .filter((c) => listKey(c) === key)
      .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((c) => c.id);

  const kept = new Map<string, Set<string>>();
  const keptIn = (key: string) => {
    let found = kept.get(key);
    if (!found) {
      found = commonOrder(order(before, key), order(after, key), (id) => !locked.has(id));
      kept.set(key, found);
    }
    return found;
  };

  const restoreKeys = new Set<string>();
  for (const change of changes) {
    const beforeKey = listKey({ group: change.group, parentId: change.beforeParentId });
    const afterKey = listKey({ group: change.group, parentId: change.afterParentId });
    const moved = beforeKey !== afterKey || change.beforeParentId !== change.afterParentId || !keptIn(afterKey).has(change.channelId);
    if (!moved || !shouldRestoreChannel(settings, change)) continue;
    restoreKeys.add(beforeKey);
    restoreKeys.add(afterKey);
  }
  if (restoreKeys.size === 0) return [];

  return changes
    .filter((change) => {
      const was: Place = { parentId: change.beforeParentId, position: change.beforePosition };
      const now: Place = { parentId: change.afterParentId, position: change.afterPosition };
      if (was.parentId === now.parentId && was.position === now.position) return false;
      return restoreKeys.has(listKey({ group: change.group, parentId: was.parentId })) || restoreKeys.has(listKey({ group: change.group, parentId: now.parentId }));
    })
    .map((change) => change.channelId);
}

function commonOrder(a: string[], b: string[], prefer: (id: string) => boolean): Set<string> {
  const weight = (id: string) => 1000 + (prefer(id) ? 1 : 0);
  const rows = a.length + 1;
  const cols = b.length + 1;
  const score: number[] = new Array(rows * cols).fill(0);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      score[i * cols + j] =
        a[i] === b[j]
          ? weight(a[i]!) + score[(i + 1) * cols + j + 1]!
          : Math.max(score[(i + 1) * cols + j]!, score[i * cols + j + 1]!);
    }
  }
  const result = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j] && score[i * cols + j] === weight(a[i]!) + score[(i + 1) * cols + j + 1]!) {
      result.add(a[i]!);
      i++;
      j++;
    } else if (score[(i + 1) * cols + j]! >= score[i * cols + j + 1]!) i++;
    else j++;
  }
  return result;
}
