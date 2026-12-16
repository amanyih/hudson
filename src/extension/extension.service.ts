import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { KeyStatsService } from '../stats/key-stats.service';
import { ExtensionResultDto } from './dto/extension-results.dto';

const PREFIX = 'kx_';
const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** At most this many browsers per account; linking one more drops the oldest. */
export const MAX_LINKS = 10;

/**
 * The browser extension's link to an account: a long-lived token per
 * browser (only its hash is stored), and its results, which feed key stats
 * and nothing that ranks.
 */
@Injectable()
export class ExtensionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keyStats: KeyStatsService,
  ) {}

  /** A new token for one browser; shown once. */
  async link(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isGuest: true },
    });
    if (!user || user.isGuest) {
      throw new ForbiddenException('Sign in to link the extension');
    }
    const token = PREFIX + randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async tx => {
      await tx.extensionLink.create({
        data: { userId, tokenHash: hash(token) },
      });
      const extra = await tx.extensionLink.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip: MAX_LINKS,
        select: { id: true },
      });
      if (extra.length) {
        await tx.extensionLink.deleteMany({
          where: { id: { in: extra.map(l => l.id) } },
        });
      }
    });
    return { token };
  }

  /** The account a token belongs to, or null. */
  async resolve(token: string | undefined) {
    if (!token?.startsWith(PREFIX)) return null;
    const link = await this.prisma.extensionLink.findUnique({
      where: { tokenHash: hash(token) },
      select: {
        id: true,
        User: {
          select: {
            id: true,
            username: true,
            UserData: { select: { displayName: true, avatar: true } },
          },
        },
      },
    });
    if (!link) return null;
    await this.prisma.extensionLink.update({
      where: { id: link.id },
      data: { lastUsedAt: new Date() },
    });
    return { linkId: link.id, user: link.User };
  }

  /** Linked browsers and synced tests, for Settings. */
  async summary(userId: string) {
    const [browsers, last, results] = await Promise.all([
      this.prisma.extensionLink.count({ where: { userId } }),
      this.prisma.extensionLink.findFirst({
        where: { userId, lastUsedAt: { not: null } },
        orderBy: { lastUsedAt: 'desc' },
        select: { lastUsedAt: true },
      }),
      this.prisma.extensionResult.count({ where: { userId } }),
    ]);
    return {
      browsers,
      lastUsedAt: last?.lastUsedAt?.toISOString() ?? null,
      results,
    };
  }

  async unlinkAll(userId: string) {
    const { count } = await this.prisma.extensionLink.deleteMany({
      where: { userId },
    });
    return { unlinked: count };
  }

  async unlink(linkId: string) {
    await this.prisma.extensionLink.deleteMany({ where: { id: linkId } });
    return { unlinked: 1 };
  }

  /**
   * Saves results the account hasn't seen and adds their key stats. Returns
   * every id it now has, so the extension can mark resends as synced too.
   */
  async save(userId: string, results: ExtensionResultDto[]) {
    const unique = [...new Map(results.map(r => [r.id, r])).values()];
    const saved = await this.prisma.$transaction(async tx => {
      const known = new Set(
        (
          await tx.extensionResult.findMany({
            where: { userId, clientId: { in: unique.map(r => r.id) } },
            select: { clientId: true },
          })
        ).map(r => r.clientId),
      );
      const fresh = unique.filter(r => !known.has(r.id));
      if (!fresh.length) return 0;
      await tx.extensionResult.createMany({
        data: fresh.map(r => ({
          userId,
          clientId: r.id,
          typedAt: new Date(Math.min(Date.parse(r.at), Date.now())),
          source: r.source,
          label: r.label ?? null,
          language: r.language,
          wpm: r.wpm,
          rawWpm: r.rawWpm,
          accuracy: r.accuracy,
          durationMs: r.durationMs,
          chars: r.chars,
          mistakes: r.mistakes,
        })),
        skipDuplicates: true,
      });
      for (const r of fresh) {
        await this.keyStats.apply(
          tx,
          userId,
          r.language,
          r.keyStats,
          r.bigramStats,
          1,
          new Date(Math.min(Date.parse(r.at), Date.now())),
        );
      }
      return fresh.length;
    });
    return { saved, ids: unique.map(r => r.id) };
  }
}
