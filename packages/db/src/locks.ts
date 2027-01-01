import type { LockService } from "@court/core";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "./generated/client";

// Лок джоб в базе.
export class DbLockService implements LockService {
  constructor(private readonly prisma: PrismaClient) {}

  async acquire(key: string, ttlSeconds: number): Promise<string | null> {
    const token = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1_000);

    const rows = await this.prisma.$queryRaw<{ owner_id: string }[]>`
      INSERT INTO job_locks (id, key, owner_id, locked_at, expires_at)
      VALUES (gen_random_uuid(), ${key}, ${token}, ${now}, ${expiresAt})
      ON CONFLICT (key) DO UPDATE
        SET owner_id = EXCLUDED.owner_id,
            locked_at = EXCLUDED.locked_at,
            expires_at = EXCLUDED.expires_at
        WHERE job_locks.expires_at < ${now}
      RETURNING owner_id
    `;

    return rows[0]?.owner_id === token ? token : null;
  }

  async release(key: string, token: string): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM job_locks WHERE key = ${key} AND owner_id = ${token}
    `;
  }
}
