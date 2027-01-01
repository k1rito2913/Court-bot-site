export type BotSide = "PLAINTIFF" | "DEFENDANT" | "PROSECUTOR" | "THIRD_PARTY" | "REPRESENTATIVE" | "OTHER";

export const BOT_SIDE_BY_ROLE: Readonly<Record<string, BotSide>> = {
  PLAINTIFF: "PLAINTIFF",
  DEFENDANT: "DEFENDANT",
  PROSECUTOR: "PROSECUTOR",
  OTHER: "OTHER",
};

export const SITE_PARTY_PREFIX = "site-party:";

export type SiteParty = { id: string; role: string; name: string; discordUserId: string | null };
export type BotParticipant = { id: string; side: string; externalName: string; externalId: string | null; discordUserId: string | null };
export type ParticipantDraft = { side: BotSide; externalName: string; externalId: string; discordUserId: string | null };

const clean = (name: string) => name.replace(/\s+/g, " ").trim();
const keyOf = (side: string, name: string) => `${side}\u0000${clean(name)}`;
const isSiteRow = (row: BotParticipant) => Boolean(row.externalId?.startsWith(SITE_PARTY_PREFIX));

// Синхронизация сторон.
export function planHearingParties(siteParties: readonly SiteParty[], existing: readonly BotParticipant[]) {
  const desired = new Map<string, ParticipantDraft>();
  for (const party of siteParties) {
    const side = BOT_SIDE_BY_ROLE[party.role];
    const name = clean(party.name);
    if (!side || !name) continue;
    const key = keyOf(side, name);
    if (!desired.has(key)) desired.set(key, { side, externalName: name, externalId: `${SITE_PARTY_PREFIX}${party.id}`, discordUserId: party.discordUserId || null });
  }

  const byKey = new Map(existing.map((row) => [keyOf(row.side, row.externalName), row]));
  const create: ParticipantDraft[] = [];
  const update: { id: string; data: { discordUserId?: string | null; externalId?: string } }[] = [];
  for (const [key, draft] of desired) {
    const row = byKey.get(key);
    if (!row) {
      create.push(draft);
      continue;
    }
    if (isSiteRow(row)) {
      if (row.discordUserId !== draft.discordUserId || row.externalId !== draft.externalId) {
        update.push({ id: row.id, data: { discordUserId: draft.discordUserId, externalId: draft.externalId } });
      }
    } else if (!row.discordUserId && draft.discordUserId) {
      update.push({ id: row.id, data: { discordUserId: draft.discordUserId } });
    }
  }
  const remove = existing.filter((row) => isSiteRow(row) && !desired.has(keyOf(row.side, row.externalName))).map((row) => row.id);
  return { create, update, remove };
}
