import type { Viewer } from "@/lib/access";

// Видимость актов.
export function documentVisibility(viewer: Viewer) {
  return viewer.isLeadership ? { deletedAt: null } : { deletedAt: null, ownerId: viewer.userId };
}

export function registryVisibility(viewer: Viewer) {
  return viewer.isLeadership
    ? { deletedAt: null }
    : { deletedAt: null, OR: [{ ownerId: viewer.userId }, { confidential: false }] };
}

export function canSee(viewer: Viewer, doc: { ownerId: string; deletedAt: Date | null }) {
  if (doc.deletedAt) return viewer.isLeadership;
  return doc.ownerId === viewer.userId || viewer.isLeadership;
}

export function canRead(viewer: Viewer, doc: { ownerId: string; deletedAt: Date | null; confidential: boolean }) {
  if (canSee(viewer, doc)) return true;
  return !doc.deletedAt && !doc.confidential;
}

// Состояние акта.
export type DocumentState = { locked: boolean; voidedAt: Date | null; deletedAt: Date | null };

export function editLock(doc: DocumentState): string | null {
  if (doc.deletedAt) return "Удалённый документ нельзя редактировать";
  if (doc.voidedAt) return "Аннулированный документ нельзя редактировать";
  if (doc.locked) return "Документ закрыт для редактирования";
  return null;
}

// Править может только автор.
export function canEditDocument(viewer: Viewer, doc: DocumentState & { ownerId: string }) {
  if (editLock(doc)) return false;
  return doc.ownerId === viewer.userId;
}
