import type { Viewer } from "@/lib/access";
import { listRoster } from "@/lib/cases";
import { normalizeContent, type DocContent } from "@/lib/doc-content";
import { prisma } from "@/lib/prisma";
import { legacySignatureOwner, signatureIdFromUrl } from "@/lib/user-signatures";

// Подписи ставит сервер.

const sameName = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU") === b.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");

type Owner = { name: string; url: string };

async function signatureOwners(viewer: Viewer): Promise<Owner[]> {
  const roster: { userId: string; name: string }[] = await listRoster(viewer);
  const people = roster.some((r) => r.userId === viewer.userId)
    ? roster
    : [...roster, { userId: viewer.userId, name: viewer.displayName }];
  if (!people.length) return [];

  const profiles = await prisma.profile.findMany({
    where: { userId: { in: people.map((p) => p.userId) } },
    select: { userId: true, signatureImage: true },
  });
  const chosen = profiles.filter((p): p is { userId: string; signatureImage: string } => Boolean(p.signatureImage));

  const ids = chosen.map((p) => signatureIdFromUrl(p.signatureImage)).filter((id): id is string => Boolean(id));
  const owned = ids.length
    ? await prisma.userSignature.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true } })
    : [];
  const ownerOf = new Map(owned.map((row) => [row.id, row.userId]));

  const urlByUser = new Map<string, string>();
  for (const profile of chosen) {
    const id = signatureIdFromUrl(profile.signatureImage);
    if (id) {
      if (ownerOf.get(id) === profile.userId) urlByUser.set(profile.userId, profile.signatureImage);
      continue;
    }
    if (legacySignatureOwner(profile.signatureImage) === profile.userId) urlByUser.set(profile.userId, profile.signatureImage);
  }

  const seen = new Set<string>();
  const owners: Owner[] = [];
  for (const person of people) {
    const url = urlByUser.get(person.userId);
    if (!url || seen.has(person.userId)) continue;
    seen.add(person.userId);
    owners.push({ name: person.name, url });
  }
  const mine = urlByUser.get(viewer.userId);
  if (mine && viewer.profile.signerName) owners.push({ name: viewer.profile.signerName, url: mine });
  return owners;
}

export async function signatureForName(viewer: Viewer, name: string): Promise<string | null> {
  const owners = await signatureOwners(viewer);
  const roster: { userId: string; name: string }[] = await listRoster(viewer);
  const colleague = roster.find((r) => r.userId !== viewer.userId && sameName(r.name, name));
  const profile = await prisma.profile.findUnique({ where: { userId: viewer.userId }, select: { signatureImage: true } });
  const mine = profile?.signatureImage ?? null;
  if (colleague) {
    const url = owners.find((o) => sameName(o.name, colleague.name))?.url ?? null;
    return url && url !== mine ? url : null;
  }
  return mine;
}

// Подписи в акте.
export async function withVerifiedSigners(viewer: Viewer, raw: string): Promise<string> {
  const content: DocContent = normalizeContent(raw || "{}");
  if (!content.signers.length) return raw;
  const owners = await signatureOwners(viewer);
  const signers = content.signers.map((signer) => {
    const { signatureImage: _ignored, ...rest } = signer;
    const name = signer.name.trim();
    const owner = name ? owners.find((o) => sameName(o.name, name)) : undefined;
    return owner ? { ...rest, signatureImage: owner.url } : rest;
  });
  return JSON.stringify({ ...content, signers });
}
