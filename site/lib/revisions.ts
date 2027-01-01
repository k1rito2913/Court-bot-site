import type { NumberingTx } from "@/lib/numbering";

export const MAX_REVISIONS = 20;

type Snapshot = { id: string; version: number; title: string; content: string | null; style: string };

// Снимок акта.
export async function snapshotDocument(tx: NumberingTx, doc: Snapshot, authorId: string) {
  await tx.documentRevision.create({
    data: { documentId: doc.id, version: doc.version, title: doc.title, content: doc.content ?? "", style: doc.style, authorId },
  });
  const extra = await tx.documentRevision.findMany({
    where: { documentId: doc.id },
    orderBy: { createdAt: "desc" },
    skip: MAX_REVISIONS,
    select: { id: true },
  });
  if (extra.length) await tx.documentRevision.deleteMany({ where: { id: { in: extra.map((row) => row.id) } } });
}
