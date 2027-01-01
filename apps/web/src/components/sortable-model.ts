// Расчёт порядка при перетаскивании. Здесь нет DOM, поэтому всё проверяется тестами.
export type SortGroup = { id: string; items: string[] };
export type SortBox = { top: number; bottom: number };

export const groupOfItem = (groups: SortGroup[], itemId: string): SortGroup | undefined => groups.find((group) => group.items.includes(itemId));

export const sameOrder = (a: SortGroup[], b: SortGroup[]): boolean => JSON.stringify(a) === JSON.stringify(b);

// Новый порядок: элемент убран отовсюду и поставлен ровно в одно место.
export function moveItem(groups: SortGroup[], itemId: string, toGroup: string, index: number): SortGroup[] {
  return groups.map((group) => {
    const items = group.items.filter((id) => id !== itemId);
    if (group.id === toGroup) items.splice(Math.max(0, Math.min(index, items.length)), 0, itemId);
    return { id: group.id, items };
  });
}

// Куда встанет элемент. Считаем по раскладке без него самого, поэтому результат зависит только
// от положения курсора: элементы разной высоты не заставляют порядок прыгать туда-обратно.
export function pickIndex(list: string[], itemId: string, boxes: Map<string, SortBox>, draggedTop: number): number {
  const own = boxes.get(itemId);
  const rest: SortBox[] = [];
  let shift = 0;

  list.forEach((id, position) => {
    if (id === itemId) {
      const next = boxes.get(list[position + 1] ?? "");
      shift = own && next ? next.top - own.top : 0;
      return;
    }
    const box = boxes.get(id);
    if (box) rest.push({ top: box.top - shift, bottom: box.bottom - shift });
  });

  if (rest.length === 0) return 0;

  const gap = rest.length > 1 ? Math.max(0, rest[1]!.top - rest[0]!.bottom) : 8;
  const slots = [...rest.map((box) => box.top), rest[rest.length - 1]!.bottom + gap];

  let best = 0;
  slots.forEach((slot, index) => {
    if (Math.abs(draggedTop - slot) < Math.abs(draggedTop - slots[best]!)) best = index;
  });
  return best;
}

// Ближайшая к курсору группа.
export function pickGroup(ids: string[], boxes: Map<string, SortBox>, pointerY: number): string | null {
  let best: string | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const id of ids) {
    const box = boxes.get(id);
    if (!box) continue;
    const away = pointerY < box.top ? box.top - pointerY : pointerY > box.bottom ? pointerY - box.bottom : 0;
    if (away < distance) {
      best = id;
      distance = away;
    }
  }
  return best;
}

// Данные поменялись во время перетаскивания: исчезнувшее убираем, новое добавляем, ничего не дублируем.
export function reconcileGroups(preview: SortGroup[], current: SortGroup[]): SortGroup[] {
  const known = new Set(current.flatMap((group) => group.items));
  const placed = new Set(preview.flatMap((group) => group.items));
  return current.map((group) => ({
    id: group.id,
    items: [
      ...(preview.find((item) => item.id === group.id)?.items ?? []).filter((id) => known.has(id)),
      ...group.items.filter((id) => !placed.has(id)),
    ],
  }));
}

// Шаг с клавиатуры: на одну позицию, на границе списка — в соседнюю группу.
export function stepItem(groups: SortGroup[], itemId: string, delta: -1 | 1, locked: string[] = []): { groups: SortGroup[]; to: string; index: number } | null {
  const from = groupOfItem(groups, itemId);
  if (!from || locked.includes(from.id) && groups.length === 1) return null;
  const position = from.items.indexOf(itemId);
  const target = position + delta;

  if (target >= 0 && target < from.items.length && !locked.includes(from.id)) {
    return { groups: moveItem(groups, itemId, from.id, target), to: from.id, index: target };
  }

  const open = groups.filter((group) => !locked.includes(group.id) || group.id === from.id);
  const neighbour = open[open.findIndex((group) => group.id === from.id) + delta];
  if (!neighbour || locked.includes(neighbour.id)) return null;
  const index = delta > 0 ? 0 : neighbour.items.length;
  return { groups: moveItem(groups, itemId, neighbour.id, index), to: neighbour.id, index };
}
