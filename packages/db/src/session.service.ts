import type { Logger } from "@court/shared";
import { randomBytes } from "node:crypto";
import { sha256 } from "@court/shared";
import type { PrismaClient } from "./generated/client";

export interface SessionUser {
  userId: string;
  discordUserId: string;
  username: string;
  isDeveloper: boolean;
}

export interface ResolvedSession {
  user: SessionUser;
  renewedUntil: Date | null;
}

const TOKEN_BYTES = 32;

export const SESSION_COOKIE = "court_session";

// Сессии.
export const DEFAULT_SESSION_MAX_AGE_HOURS = 2_160;

export class SessionService {
  private static readonly TOUCH_INTERVAL_MS = 60_000;

  private static readonly RENEW_AFTER_RATIO = 0.5;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly ttlHours: number,
    private readonly logger?: Logger,
    private readonly maxAgeHours: number = DEFAULT_SESSION_MAX_AGE_HOURS,
  ) {}

  get ttlSeconds(): number {
    return this.ttlHours * 3_600;
  }

  async create(userId: string, meta: { userAgent?: string; ipAddress?: string }): Promise<string> {
    const token = randomBytes(TOKEN_BYTES).toString("base64url");

    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256(token),
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        ipAddress: meta.ipAddress ?? null,
        expiresAt: this.expiryFromNow(),
      },
    });

    return token;
  }

  async resolve(token: string): Promise<ResolvedSession | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });

    if (!session) return null;

    const now = new Date();
    const hardLimit = this.hardLimitFor(session.createdAt);

    if (session.expiresAt <= now || hardLimit <= now) {
      // Ошибки базы не глотаем.
      await this.prisma.session
        .delete({ where: { id: session.id } })
        .catch((err: unknown) => this.onCleanupError(err, "удаление истёкшей сессии"));

      return null;
    }

    const user: SessionUser = {
      userId: session.user.id,
      discordUserId: session.user.discordUserId,
      username: session.user.username,
      isDeveloper: session.user.isDeveloper,
    };

    const lifetimeMs = this.ttlHours * 3_600_000;
    const remainingMs = session.expiresAt.getTime() - now.getTime();

    const staleSince = now.getTime() - session.lastSeenAt.getTime();
    const shouldTouch = staleSince >= SessionService.TOUCH_INTERVAL_MS;

    if (remainingMs > lifetimeMs * SessionService.RENEW_AFTER_RATIO) {
      if (shouldTouch) {
        await this.prisma.session
          .update({ where: { id: session.id }, data: { lastSeenAt: now } })
          .catch((err: unknown) => this.onCleanupError(err, "отметка активности сессии"));
      }

      return { user, renewedUntil: null };
    }

    const sliding = this.expiryFromNow();
    const renewedUntil = sliding > hardLimit ? hardLimit : sliding;
    if (renewedUntil.getTime() <= session.expiresAt.getTime()) {
      if (shouldTouch) {
        await this.prisma.session
          .update({ where: { id: session.id }, data: { lastSeenAt: now } })
          .catch((err: unknown) => this.onCleanupError(err, "отметка активности сессии"));
      }
      return { user, renewedUntil: null };
    }
    await this.prisma.session.update({
      where: { id: session.id },
      data: { expiresAt: renewedUntil, lastSeenAt: now },
    });

    return { user, renewedUntil };
  }

  async destroy(token: string): Promise<void> {
    await this.prisma.session
      .delete({ where: { tokenHash: sha256(token) } })
      .catch((err: unknown) => this.onCleanupError(err, "удаление сессии при выходе"));
  }

  private onCleanupError(err: unknown, operation: string): void {
    const code = (err as { code?: string })?.code;
    if (code === "P2025") return;

    this.logger?.warn(
      { err: err instanceof Error ? err.message : String(err), operation, code },
      "Не удалось подчистить сессию",
    );
  }

  async destroyAllFor(userId: string): Promise<number> {
    const result = await this.prisma.session.deleteMany({ where: { userId } });
    return result.count;
  }

  async purgeExpired(): Promise<number> {
    const result = await this.prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date() } },
          { createdAt: { lte: new Date(Date.now() - this.maxAgeHours * 3_600_000) } },
        ],
      },
    });
    return result.count;
  }

  private expiryFromNow(): Date {
    return new Date(Date.now() + this.ttlHours * 3_600_000);
  }

  private hardLimitFor(createdAt: Date): Date {
    return new Date(createdAt.getTime() + this.maxAgeHours * 3_600_000);
  }
}
