import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  NotificationType,
  Prisma,
  Race,
  RaceStatus,
  WinRule,
} from '@prisma/client';
import { EventEmitter } from 'node:events';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressService } from '../progress/progress.service';
import { Config, RaceConfig } from '../shared/types/config.type';
import { Language } from '../shared/types/types.config';
import {
  CreateRaceDto,
  RaceListQueryDto,
  UpdateRaceDto,
} from './dto/create-race.dto';
import { generateRaceName } from './race-name';
import {
  completionTimeOf,
  rankFinishers,
  scoreFinish,
  WinRuleId,
} from './race-scoring';
import { ProgressTrack } from './progress-track';
import {
  curveFromPractice,
  curveFromRace,
  Ghost,
  ghostFinishMs,
  ghostPosition,
  ghostWpm,
  DEFAULT_GHOST_ACCURACY,
} from './ghosts';
import { randomUUID } from 'node:crypto';
import { rankedResult, publicTypist } from '../result/ranked';
import { GrowthService, NEW_RACER_MS } from '../growth/growth.service';
import {
  isProvisional,
  PLACEMENT_RACES,
  ratingChanges,
  START_RATING,
} from './rating';
import { RACE_TEMPLATES } from './race-templates';
import { RaceTextService } from './race-text.service';
import { errorReporter } from '../telemetry/errors';
import { inSpan } from '../telemetry/tracing';
import { RaceKind, telemetry } from '../telemetry/metrics';
import { retryWhenBusy } from '../prisma/busy-retry';

const kindOf = (race: { quick: boolean }): RaceKind =>
  race.quick ? 'quick' : 'custom';

/** Lobbies nobody started within this long drop out of lists and counts. */
const STALE_LOBBY_MS = 2 * 60 * 60 * 1000;
/** Most racers on one grid (watchers are unlimited). */
export const MAX_RACERS = 50;

/** A quick race fills up to this many racers with ghosts. */
export const QUICK_RACE_SIZE = 3;
/** How often ghosts' positions go out while a race runs. */
const GHOST_TICK_MS = 200;

/** Quick races prefer lobbies averaging within this of your rating. */
const MATCH_BAND = 250;

/** Finishes arriving slightly after the deadline (network latency) count. */
const DEADLINE_GRACE_MS = 2_000;

type Profile = {
  id: string;
  username: string;
  displayName: string;
  avatar: string;
  /** Practice personal best (wpm). */
  bestWpm: number;
  xp: number;
  /** Races finished and won (all time). */
  races: number;
  wins: number;
  /** A guest (no account): no public profile to link to. */
  guest: boolean;
  /** Race rating (null for guests and ghosts); provisional while settling. */
  rating: number | null;
  provisional?: boolean;
  /** A replay of someone's real run, not a live racer (see ghosts.ts). */
  ghost?: boolean;
  /** Set when they picked a name for this race: their profile name. */
  profileName?: string;
};

export type RaceParticipantState = Profile & {
  /** Finishing order (1 = first across the line), null while racing. */
  place: number | null;
  position: number;
  wpm: number;
  finished: boolean;
  connected: boolean;
};

export type RaceResultState = {
  /** A user id, or a ghost's id for a ranked ghost (ghost: true). */
  userId: string;
  ghost?: boolean;
  username: string;
  displayName: string;
  avatar: string;
  guest: boolean;
  rank: number;
  wpm: number;
  accuracy: number;
  completionTime: number | null;
  isWinner: boolean;
  score: number;
  mistakes: number;
  /** Race rating after this race and the change (null: not rated). */
  rating: number | null;
  ratingChange: number | null;
  /** Rated races after this one (null: not rated); 5 means just placed. */
  ratedRaces: number | null;
  /** This race set the racer's best rating. */
  newPeak: boolean;
};

export type RaceState = {
  id: string;
  name: string;
  description: string | null;
  status: RaceStatus;
  subMode: number;
  language: string;
  hasNumbers: boolean;
  hasPunctuation: boolean;
  isPublic: boolean;
  winRule: WinRule;
  minAccuracy: number;
  template: string | null;
  /** Hidden until the countdown starts so it can't be pre-practised. */
  text: string;
  host: Profile;
  participants: RaceParticipantState[];
  invitedUsers: string[];
  startTime: string | null;
  endsAt: string | null;
  serverTime: string;
  results: RaceResultState[];
  /** Set once someone starts a rematch of this race. */
  rematchId: string | null;
  /** Made by Quick race: starts by itself at quickStartAt. */
  quick: boolean;
  quickStartAt: string | null;
  /** The daily Grand Prix (YYYY-MM-DD), null for other races. */
  grandPrix: string | null;
  createdAt: string;
};

export type RaceListItem = {
  id: string;
  name: string;
  description: string | null;
  status: RaceStatus;
  subMode: number;
  language: string;
  isPublic: boolean;
  hasNumbers: boolean;
  hasPunctuation: boolean;
  winRule: WinRule;
  minAccuracy: number;
  template: string | null;
  host: Profile;
  participantCount: number;
  /** Average practice best of the racers on the grid (0 if none). */
  gridWpm: number;
  /** The first few racers, for avatar stacks. */
  racers: Profile[];
  createdAt: Date;
};

/** Events the gateway relays to sockets. */
export interface RaceServiceEvents {
  state: [raceId: string];
  progress: [raceId: string, userId: string, position: number, wpm: number];
}

@Injectable()
export class RaceService
  implements OnApplicationBootstrap, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RaceService.name);
  readonly events = new EventEmitter<RaceServiceEvents>();

  /** Live typing position per race and user (not persisted). */
  private progress = new Map<string, Map<string, number>>();
  /** What the server saw of each racer's typing (timeline, corrections). */
  private tracks = new Map<string, Map<string, ProgressTrack>>();
  private live = new Map<
    string,
    { length: number; startTime: Date; racers: Set<string> }
  >();
  /** Open socket count per race and user, maintained by the gateway. */
  private presence = new Map<string, Map<string, number>>();
  private timers = new Map<string, NodeJS.Timeout[]>();

  constructor(
    private prisma: PrismaService,
    private progressService: ProgressService,
    private text: RaceTextService,
    private config: ConfigService,
    private notifications: NotificationService,
    private growth: GrowthService,
  ) {}

  private get raceConfig() {
    return this.config.get<RaceConfig>(Config.RACE);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Re-arm timers for races that were in flight when the server stopped. */
  async onApplicationBootstrap() {
    const inFlight = await this.prisma.race.findMany({
      where: {
        OR: [
          { status: { in: [RaceStatus.COUNTDOWN, RaceStatus.RUNNING] } },
          { status: RaceStatus.WAITING, quick: true },
        ],
      },
    });
    for (const race of inFlight) this.schedule(race);
    if (inFlight.length) {
      this.logger.log({ count: inFlight.length }, 'Recovered in-flight races');
    }
  }

  onModuleDestroy() {
    this.stopObserving?.();
    for (const handles of this.timers.values()) handles.forEach(clearTimeout);
    this.timers.clear();
  }

  private stopObserving?: () => void;

  /** Open races by status, sampled when metrics are collected. */
  onModuleInit() {
    this.stopObserving = telemetry.observeRaces(async () => {
      const rows = await this.prisma.race.groupBy({
        by: ['status'],
        where: {
          status: {
            in: [RaceStatus.WAITING, RaceStatus.COUNTDOWN, RaceStatus.RUNNING],
          },
        },
        _count: { _all: true },
      });
      // Every open status, zeros included, so "no races" is a value.
      return {
        [RaceStatus.WAITING]: 0,
        [RaceStatus.COUNTDOWN]: 0,
        [RaceStatus.RUNNING]: 0,
        ...Object.fromEntries(rows.map(r => [r.status, r._count._all])),
      };
    });
  }

  /** A timer's work failed: nobody is waiting on it, so log and report. */
  private timerFailed(raceId: string, what: string) {
    return (error: unknown) => {
      this.logger.error({ err: error, raceId }, what);
      errorReporter.capture(error, { source: 'race-timer', raceId });
    };
  }

  private schedule(race: Race) {
    this.clearTimers(race.id);
    const handles: NodeJS.Timeout[] = [];
    const now = Date.now();
    if (race.status === RaceStatus.WAITING && race.quick && race.quickStartAt) {
      handles.push(
        setTimeout(
          () =>
            void inSpan('race.auto-start', { 'race.id': race.id }, () =>
              this.autoStart(race.id),
            ).catch(this.timerFailed(race.id, 'Auto-starting race failed')),
          Math.max(0, race.quickStartAt.getTime() - now),
        ),
      );
    }
    const ghosts = ghostsOf(race);
    if (
      ghosts.length &&
      (race.status === RaceStatus.COUNTDOWN ||
        race.status === RaceStatus.RUNNING)
    ) {
      handles.push(this.ghostTicker(race, ghosts));
    }
    if (race.status === RaceStatus.COUNTDOWN) {
      handles.push(
        setTimeout(
          () =>
            void inSpan('race.begin', { 'race.id': race.id }, () =>
              this.begin(race.id),
            ).catch(this.timerFailed(race.id, 'Starting race failed')),
          Math.max(0, race.startTime.getTime() - now),
        ),
      );
    }
    if (race.endsAt) {
      handles.push(
        setTimeout(
          () =>
            void inSpan('race.finalize', { 'race.id': race.id }, () =>
              this.finalize(race.id),
            ).catch(this.timerFailed(race.id, 'Finalizing race failed')),
          Math.max(0, race.endsAt.getTime() - now + DEADLINE_GRACE_MS),
        ),
      );
    }
    this.timers.set(race.id, handles);
  }

  /** Moves the ghosts along while the race runs (their progress events). */
  private ghostTicker(race: Race, ghosts: Ghost[]) {
    const length = Array.from(race.text).length;
    const start = race.startTime.getTime();
    const last = new Map<string, number>();
    const ticker = setInterval(() => {
      const elapsed = Date.now() - start;
      if (elapsed <= 0) return;
      let moving = false;
      for (const ghost of ghosts) {
        const position = ghostPosition(ghost, elapsed, length);
        if (position < length) moving = true;
        if (last.get(ghost.id) === position) continue;
        last.set(ghost.id, position);
        this.events.emit(
          'progress',
          race.id,
          ghost.id,
          position,
          ghostWpm(position, elapsed),
        );
      }
      if (!moving) clearInterval(ticker);
    }, GHOST_TICK_MS);
    ticker.unref();
    return ticker;
  }

  private clearTimers(raceId: string) {
    this.timers.get(raceId)?.forEach(clearTimeout);
    this.timers.delete(raceId);
  }

  private async begin(raceId: string) {
    const { count } = await this.prisma.race.updateMany({
      where: { id: raceId, status: RaceStatus.COUNTDOWN },
      data: { status: RaceStatus.RUNNING },
    });
    if (count) this.events.emit('state', raceId);
  }

  // --------------------------------------------------------------------- CRUD

  async create(
    dto: CreateRaceDto,
    userId: string,
    { rematch = false }: { rematch?: boolean } = {},
  ): Promise<RaceState> {
    const invited = dto.invitedUsers.length
      ? await this.prisma.user.findMany({
          where: { id: { in: dto.invitedUsers, not: userId } },
          select: { id: true },
        })
      : [];
    const invitedUsers = invited.map(u => u.id);
    const template = dto.template ? RACE_TEMPLATES[dto.template] : undefined;
    const settings = {
      subMode: template?.subMode ?? dto.subMode,
      hasNumbers: template?.hasNumbers ?? dto.hasNumbers,
      hasPunctuation: template?.hasPunctuation ?? dto.hasPunctuation,
      winRule: (template?.winRule ?? dto.winRule ?? 'SCORE') as WinRule,
      minAccuracy: template?.minAccuracy ?? dto.minAccuracy ?? 90,
      template: template ? dto.template : null,
    };

    const race = await this.prisma.$transaction(async tx => {
      const race = await tx.race.create({
        data: {
          name: dto.name || generateRaceName(),
          description: dto.description,
          ...settings,
          language: dto.language,
          isPublic: dto.isPublic,
          text: this.text.generate({
            words: settings.subMode,
            language: dto.language as Language,
            punctuation: settings.hasPunctuation,
            numbers: settings.hasNumbers,
          }),
          startTime: new Date(),
          participants: [userId],
          invitedUsers,
          userId,
        },
      });
      if (invitedUsers.length) {
        await tx.notification.createMany({
          data: invitedUsers.map(invitee => ({
            userId: invitee,
            title: rematch ? 'Rematch' : 'Race invitation',
            description: rematch
              ? `Line up again for "${race.name}".`
              : `You were invited to "${race.name}".`,
            type: NotificationType.INFO,
            kind: rematch ? 'race_rematch' : 'race_invite',
            targetUrl: `/typing/race/${race.id}`,
          })),
        });
      }
      return race;
    });

    this.notifications.ping(invitedUsers);
    this.growth.record(
      rematch
        ? 'rematch'
        : dto.origin === 'challenge'
          ? 'challenge'
          : 'race_created',
      { userId, raceId: race.id, meta: { template: race.template } },
    );
    // Rematches and challenges are races too.
    if (rematch || dto.origin === 'challenge') {
      this.growth.record('race_created', { userId, raceId: race.id });
    }
    return this.buildState(race);
  }

  /** Open races the user can see: public ones, ones they host or were invited to. */
  async listOpen(
    q: RaceListQueryDto,
    userId?: string,
  ): Promise<RaceListItem[]> {
    const { page, limit } = q;
    const filters: Prisma.RaceWhereInput[] = [];
    if (q.q) {
      const term = q.q.replace(/^@/, '');
      filters.push({
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { User: { username: { contains: term, mode: 'insensitive' } } },
          {
            User: {
              UserData: {
                displayName: { contains: term, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    }
    if (q.language) filters.push({ language: q.language });
    if (q.template === 'custom') filters.push({ template: null });
    else if (q.template) filters.push({ template: q.template });
    if (q.winRule) filters.push({ winRule: q.winRule });
    if (q.minWords) filters.push({ subMode: { gte: q.minWords } });
    if (q.maxWords) filters.push({ subMode: { lte: q.maxWords } });
    const statuses =
      q.status === 'open'
        ? [RaceStatus.WAITING]
        : q.status === 'live'
          ? [RaceStatus.COUNTDOWN, RaceStatus.RUNNING]
          : [RaceStatus.WAITING, RaceStatus.COUNTDOWN, RaceStatus.RUNNING];
    const races = await this.prisma.race.findMany({
      where: {
        AND: filters,
        status: { in: statuses },
        NOT: {
          status: RaceStatus.WAITING,
          createdAt: { lt: new Date(Date.now() - STALE_LOBBY_MS) },
        },
        // Never filter on an undefined user: Prisma would ignore the clause.
        OR: userId
          ? [
              { isPublic: true },
              { userId },
              { invitedUsers: { has: userId } },
              { participants: { has: userId } },
            ]
          : [{ isPublic: true }],
      },
      include: {
        User: {
          select: {
            id: true,
            username: true,
            UserData: { select: { displayName: true, avatar: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: page * limit,
      take: limit,
    });

    const racers = await this.profiles([
      ...new Set(races.flatMap(r => [r.userId, ...r.participants])),
    ]);
    return races.map(race => ({
      id: race.id,
      name: race.name,
      description: race.description,
      status: race.status,
      subMode: race.subMode,
      language: race.language,
      isPublic: race.isPublic,
      hasNumbers: race.hasNumbers,
      hasPunctuation: race.hasPunctuation,
      winRule: race.winRule,
      minAccuracy: race.minAccuracy,
      template: race.template,
      host: racers.get(race.userId),
      participantCount: race.participants.length,
      gridWpm: race.participants.length
        ? Math.round(
            race.participants.reduce(
              (sum, id) => sum + (racers.get(id)?.bestWpm ?? 0),
              0,
            ) / race.participants.length,
          )
        : 0,
      racers: race.participants.slice(0, 8).map(id => racers.get(id)),
      createdAt: race.createdAt,
    }));
  }

  /** State for broadcasting to a race room (no per-user visibility check). */
  /**
   * What a shared race link shows in previews (Discord, WhatsApp, X…):
   * name, settings, how many are in and the top five. Anyone with the link
   * can open the race anyway, so nothing here is private.
   */
  async card(raceId: string) {
    const race = await this.findRace(raceId);
    const [host, results] = await Promise.all([
      this.prisma.userData.findUnique({
        where: { userId: race.userId },
        select: { displayName: true },
      }),
      this.prisma.raceResult.findMany({
        where: { raceId, completionTime: { not: null } },
        orderBy: { rank: 'asc' },
        take: 5,
        select: {
          rank: true,
          wpm: true,
          accuracy: true,
          userId: true,
          participant: {
            select: { UserData: { select: { displayName: true } } },
          },
        },
      }),
    ]);
    return {
      id: race.id,
      name: race.name,
      status: race.status,
      subMode: race.subMode,
      language: race.language,
      template: race.template,
      winRule: race.winRule,
      hasPunctuation: race.hasPunctuation,
      hasNumbers: race.hasNumbers,
      host: racerNamesOf(race)[race.userId] || host?.displayName || 'A racer',
      racers: race.participants.length,
      startedAt: race.startedAt,
      // Ghosts are ranked too (labelled), so the podium has no gaps.
      podium: [
        ...results.map(r => ({
          rank: r.rank,
          name:
            racerNamesOf(race)[r.userId] ||
            r.participant?.UserData?.displayName ||
            'Racer',
          wpm: Math.round(r.wpm),
          accuracy: Math.round(r.accuracy * 10) / 10,
        })),
        ...ghostsOf(race)
          .filter(g => g.result?.completionTime != null)
          .map(g => ({
            rank: g.result.rank,
            name: `${g.displayName} (ghost)`,
            wpm: Math.round(g.result.wpm),
            accuracy: Math.round(g.result.accuracy * 10) / 10,
          })),
      ]
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 5),
    };
  }

  async snapshot(raceId: string): Promise<RaceState> {
    return this.buildState(await this.findRace(raceId));
  }

  /** Whether the user takes part in the race (as opposed to watching). */
  async isParticipant(raceId: string, userId: string) {
    return (await this.findRace(raceId)).participants.includes(userId);
  }

  async getState(raceId: string, userId: string): Promise<RaceState> {
    const race = await this.findVisible(raceId, userId);
    return this.buildState(race);
  }

  /**
   * Host edits the lobby. Changing the length, language, punctuation or
   * numbers deals a fresh text.
   */
  async update(
    raceId: string,
    userId: string,
    dto: UpdateRaceDto,
  ): Promise<RaceState> {
    const race = await this.findRace(raceId);
    if (race.grandPrixDate) {
      throw new ForbiddenException('The Grand Prix runs itself');
    }
    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can change the race');
    }
    // A template sets length, extras and rule together; changing any of
    // those by hand makes the race "custom".
    const template = dto.template ? RACE_TEMPLATES[dto.template] : undefined;
    const changes: Prisma.RaceUpdateManyMutationInput = { ...dto };
    if (template) {
      Object.assign(changes, {
        subMode: template.subMode,
        hasNumbers: template.hasNumbers,
        hasPunctuation: template.hasPunctuation,
        winRule: template.winRule,
        minAccuracy: template.minAccuracy,
      });
    } else if (
      dto.template === null ||
      (
        [
          'subMode',
          'hasNumbers',
          'hasPunctuation',
          'winRule',
          'minAccuracy',
        ] as const
      ).some(key => dto[key] !== undefined && dto[key] !== race[key])
    ) {
      changes.template = null;
    }
    const next = {
      subMode: (changes.subMode as number) ?? race.subMode,
      language: dto.language ?? race.language,
      hasNumbers: (changes.hasNumbers as boolean) ?? race.hasNumbers,
      hasPunctuation:
        (changes.hasPunctuation as boolean) ?? race.hasPunctuation,
    };
    const textChanged =
      next.subMode !== race.subMode ||
      next.language !== race.language ||
      next.hasNumbers !== race.hasNumbers ||
      next.hasPunctuation !== race.hasPunctuation;

    const { count } = await this.prisma.race.updateMany({
      where: { id: raceId, status: RaceStatus.WAITING },
      data: {
        ...changes,
        ...(textChanged && {
          text: this.text.generate({
            words: next.subMode,
            language: next.language as Language,
            punctuation: next.hasPunctuation,
            numbers: next.hasNumbers,
          }),
        }),
      },
    });
    if (!count) {
      throw new BadRequestException('The race has already started');
    }
    this.events.emit('state', raceId);
    return this.buildState(await this.findRace(raceId));
  }

  /** Anyone in the lobby can invite more players. */
  async invite(
    raceId: string,
    userId: string,
    userIds: string[],
  ): Promise<RaceState> {
    const race = await this.findRace(raceId);
    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('Join the race to invite players');
    }
    if (race.status !== RaceStatus.WAITING) {
      throw new BadRequestException('The race has already started');
    }
    const candidates = userIds.filter(
      id =>
        id !== userId &&
        !race.participants.includes(id) &&
        !race.invitedUsers.includes(id),
    );
    const found = candidates.length
      ? await this.prisma.user.findMany({
          where: { id: { in: candidates } },
          select: { id: true },
        })
      : [];
    const added = found.map(u => u.id);
    if (added.length) {
      await this.prisma.$transaction([
        this.prisma.race.update({
          where: { id: raceId },
          data: { invitedUsers: { push: added } },
        }),
        this.prisma.notification.createMany({
          data: added.map(invitee => ({
            userId: invitee,
            title: 'Race invitation',
            description: `You were invited to "${race.name}".`,
            type: NotificationType.INFO,
            kind: 'race_invite',
            targetUrl: `/typing/race/${race.id}`,
          })),
        }),
      ]);
      this.notifications.ping(added);
      this.events.emit('state', raceId);
    }
    return this.buildState(await this.findRace(raceId));
  }

  /** Host cancels a race that hasn't started. */
  async cancel(raceId: string, userId: string): Promise<RaceState> {
    const race = await this.findRace(raceId);
    if (race.grandPrixDate) {
      throw new ForbiddenException('The Grand Prix runs itself');
    }
    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can cancel this race');
    }
    const { count } = await this.prisma.race.updateMany({
      where: { id: raceId, status: RaceStatus.WAITING },
      data: { status: RaceStatus.CANCELLED },
    });
    if (!count) {
      throw new BadRequestException(
        'Only races that have not started can be cancelled',
      );
    }
    this.forget(raceId);
    this.events.emit('state', raceId);
    return this.buildState(await this.findRace(raceId));
  }

  // ------------------------------------------------------------ participation

  async join(raceId: string, userId: string): Promise<RaceState> {
    const race = await this.findVisible(raceId, userId);
    if (race.participants.includes(userId)) {
      return this.buildState(race);
    }
    if (race.status !== RaceStatus.WAITING) {
      // Late arrivals can still watch.
      return this.buildState(race);
    }

    const updated = await this.prisma.$transaction(async tx => {
      const fresh = await tx.race.findUniqueOrThrow({ where: { id: raceId } });
      if (
        fresh.status !== RaceStatus.WAITING ||
        fresh.participants.includes(userId)
      ) {
        return fresh;
      }
      if (fresh.participants.length >= MAX_RACERS) {
        throw new BadRequestException(
          `This race is full (${MAX_RACERS} racers)`,
        );
      }
      return tx.race.update({
        where: { id: raceId },
        data: { participants: { push: userId } },
      });
    });
    const ready = await this.hurryQuick(updated);
    this.events.emit('state', raceId);
    if (ready.participants.includes(userId) && race.userId !== userId) {
      void this.noteArrival(raceId, userId);
    }
    return this.buildState(ready);
  }

  /** A second racer in a quick lobby: start soon rather than at the latest. */
  private async hurryQuick(race: Race): Promise<Race> {
    if (
      !race.quick ||
      race.grandPrixDate ||
      race.status !== RaceStatus.WAITING ||
      race.participants.length < 2 ||
      !race.quickStartAt
    ) {
      return race;
    }
    const soon = new Date(Date.now() + this.raceConfig.quickJoinedMs);
    if (race.quickStartAt <= soon) return race;
    const { count } = await this.prisma.race.updateMany({
      where: { id: race.id, status: RaceStatus.WAITING },
      data: { quickStartAt: soon },
    });
    if (!count) return race;
    const updated = await this.findRace(race.id);
    this.schedule(updated);
    return updated;
  }

  // ------------------------------------------------------------- quick race

  /**
   * Matchmaking: the fullest open quick lobby in this language that has
   * room, or a new one. Serialised per language so two people pressing
   * "Quick race" at once land together instead of in two empty lobbies.
   */
  async quick(userId: string, language = 'english'): Promise<RaceState> {
    const template = RACE_TEMPLATES.classic;
    // A lobby about to start is too late to join (no time to get ready).
    const lastCall = Math.min(1_000, this.raceConfig.quickJoinedMs / 2);
    // Pressed during a burst: wait for a connection rather than fail.
    const { race, created } = await retryWhenBusy(() =>
      this.prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quick-race:${language}`}))`;
        const open = await tx.race.findMany({
          where: {
            quick: true,
            grandPrixDate: null,
            status: RaceStatus.WAITING,
            language,
            quickStartAt: { gt: new Date(Date.now() + lastCall) },
          },
          orderBy: { createdAt: 'asc' },
        });
        const mine = open.find(r => r.participants.includes(userId));
        if (mine) return { race: mine, created: false };
        const best = await this.matchLobby(
          tx,
          userId,
          open.filter(r => r.participants.length < MAX_RACERS),
        );
        if (best) {
          const race = await tx.race.update({
            where: { id: best.id },
            data: { participants: { push: userId } },
          });
          return { race, created: false };
        }
        const race = await tx.race.create({
          data: {
            name: generateRaceName(),
            subMode: template.subMode,
            hasNumbers: template.hasNumbers,
            hasPunctuation: template.hasPunctuation,
            winRule: template.winRule as WinRule,
            minAccuracy: template.minAccuracy,
            template: 'classic',
            language,
            isPublic: true,
            quick: true,
            quickStartAt: new Date(Date.now() + this.raceConfig.quickFillMs),
            text: this.text.generate({
              words: template.subMode,
              language: language as Language,
              punctuation: template.hasPunctuation,
              numbers: template.hasNumbers,
            }),
            startTime: new Date(),
            participants: [userId],
            invitedUsers: [],
            userId,
          },
        });
        return { race, created: true };
      }),
    );

    if (created) {
      this.growth.record('race_created', {
        userId,
        raceId: race.id,
        meta: { template: 'classic', quick: true },
      });
      this.schedule(race);
      return this.buildState(race);
    }
    const ready = await this.hurryQuick(race);
    this.events.emit('state', race.id);
    if (race.userId !== userId) void this.noteArrival(race.id, userId);
    return this.buildState(ready);
  }

  /**
   * Joins the day's Grand Prix lobby, opening it (as its nominal host) if
   * you're the first. It starts by itself at `startsAt`, like a quick race:
   * ghosts fill a thin grid and nobody controls it.
   */
  async joinGrandPrix(
    userId: string,
    slot: { date: string; startsAt: Date; name: string },
  ): Promise<RaceState> {
    const template = RACE_TEMPLATES.classic;
    const existing = await this.prisma.race.findUnique({
      where: { grandPrixDate: slot.date },
    });
    if (existing) return this.join(existing.id, userId);
    try {
      const race = await this.prisma.race.create({
        data: {
          name: slot.name,
          subMode: template.subMode,
          hasNumbers: template.hasNumbers,
          hasPunctuation: template.hasPunctuation,
          winRule: template.winRule as WinRule,
          minAccuracy: template.minAccuracy,
          template: 'classic',
          language: 'english',
          isPublic: true,
          quick: true,
          quickStartAt: slot.startsAt,
          grandPrixDate: slot.date,
          text: this.text.generate({
            words: template.subMode,
            language: 'english' as Language,
            punctuation: template.hasPunctuation,
            numbers: template.hasNumbers,
          }),
          startTime: new Date(),
          participants: [userId],
          invitedUsers: [],
          userId,
        },
      });
      this.schedule(race);
      this.events.emit('state', race.id);
      return this.buildState(race);
    } catch (error) {
      // Someone else opened it at the same moment: join theirs.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const race = await this.prisma.race.findUniqueOrThrow({
          where: { grandPrixDate: slot.date },
        });
        return this.join(race.id, userId);
      }
      throw error;
    }
  }

  /**
   * Matchmaking: the fullest lobby whose racers average within MATCH_BAND of
   * your rating, else the fullest of all (a race now beats a perfect match
   * later). Guests count as a new racer's rating.
   */
  private async matchLobby(
    tx: Prisma.TransactionClient,
    userId: string,
    lobbies: Race[],
  ): Promise<Race | undefined> {
    if (lobbies.length <= 1) return lobbies[0];
    const ids = [...new Set([userId, ...lobbies.flatMap(r => r.participants)])];
    const users = await tx.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, raceRating: true, isGuest: true },
    });
    const ratingOf = new Map(
      users.map(u => [u.id, u.isGuest ? START_RATING : u.raceRating]),
    );
    const mine = ratingOf.get(userId) ?? START_RATING;
    const distance = (race: Race) => {
      const ratings = race.participants.map(
        id => ratingOf.get(id) ?? START_RATING,
      );
      const avg = ratings.reduce((a, b) => a + b, 0) / (ratings.length || 1);
      return Math.abs(avg - mine);
    };
    const byFit = (a: Race, b: Race) =>
      b.participants.length - a.participants.length ||
      distance(a) - distance(b);
    const close = lobbies.filter(r => distance(r) <= MATCH_BAND);
    return [...(close.length ? close : lobbies)].sort(byFit)[0];
  }

  /**
   * A quick lobby's time is up: drop it if nobody is here any more,
   * otherwise fill it with ghosts and start the countdown.
   */
  async autoStart(raceId: string): Promise<void> {
    const race = await this.prisma.race.findUnique({ where: { id: raceId } });
    if (!race || race.status !== RaceStatus.WAITING || !race.quick) return;
    const here = race.participants.filter(id => this.isConnected(raceId, id));
    if (here.length === 0) {
      await this.prisma.race.updateMany({
        where: { id: raceId, status: RaceStatus.WAITING },
        data: { status: RaceStatus.CANCELLED },
      });
      this.forget(raceId);
      this.events.emit('state', raceId);
      return;
    }
    await this.beginCountdown(race);
  }

  /**
   * Real runs to race against: finished race timelines first, then ranked
   * practice tests, from public typists near the racers' own speed.
   */
  private async pickGhosts(race: Race, need: number): Promise<Ghost[]> {
    if (need <= 0) return [];
    const humans = race.participants;
    const [skill] = await this.prisma.$queryRaw<{ wpm: number | null }[]>`
      SELECT AVG(NULLIF(ud."personalBest", 0)) AS "wpm"
      FROM "UserData" ud WHERE ud."userId" IN (${Prisma.join(humans)})
    `;
    const target = skill?.wpm ?? 45;
    type Candidate = {
      userId: string;
      username: string;
      displayName: string;
      avatar: string;
      wpm: number;
      accuracy: number;
      timeline?: number[];
      keySpacing?: number[];
      rawWpm?: number;
    };
    const fromRaces = await this.prisma.$queryRaw<Candidate[]>`
      SELECT rr."userId", u."username",
        COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
        COALESCE(ud."avatar", '') AS "avatar", rr."wpm", rr."accuracy", rr."timeline"
      FROM "RaceResult" rr
      JOIN "Race" r ON r."id" = rr."raceId"
      JOIN "User" u ON u."id" = rr."userId"
      LEFT JOIN "UserData" ud ON ud."userId" = rr."userId"
      WHERE rr."completionTime" IS NOT NULL
        AND cardinality(rr."timeline") >= 8
        AND r."language" = ${race.language}
        AND ${publicTypist(Prisma.raw('rr."userId"'))}
        AND u."allowGhost"
        AND rr."userId" NOT IN (${Prisma.join(humans)})
      ORDER BY ABS(rr."wpm" - ${target}) LIMIT 40
    `;
    const fromPractice = await this.prisma.$queryRaw<Candidate[]>`
      SELECT r."userId", u."username",
        COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
        COALESCE(ud."avatar", '') AS "avatar", r."wpm", r."accuracy", r."rawWpm", r."keySpacing"
      FROM "Result" r
      JOIN "User" u ON u."id" = r."userId"
      LEFT JOIN "UserData" ud ON ud."userId" = r."userId"
      WHERE ${rankedResult()} AND ${publicTypist()}
        AND u."allowGhost"
        AND r."testLanguage" = ${race.language}
        AND cardinality(r."keySpacing") >= 30
        AND r."userId" NOT IN (${Prisma.join(humans)})
      ORDER BY ABS(r."wpm" - ${target}) LIMIT 40
    `;

    // Some variety: shuffle within the closest few, one ghost per typist.
    const ghosts: Ghost[] = [];
    const used = new Set<string>();
    for (const pool of [fromRaces, fromPractice]) {
      const near = pool.slice(0, 12).sort(() => Math.random() - 0.5);
      for (const c of [...near, ...pool.slice(12)]) {
        if (ghosts.length >= need) return ghosts;
        if (used.has(c.userId)) continue;
        const samples = c.timeline
          ? curveFromRace(c.timeline)
          : curveFromPractice(c.keySpacing ?? [], c.wpm, c.rawWpm ?? 0);
        if (!samples) continue;
        used.add(c.userId);
        ghosts.push({
          id: `ghost-${randomUUID()}`,
          username: c.username,
          displayName: c.displayName,
          avatar: c.avatar,
          source: c.timeline ? 'race' : 'practice',
          samples,
          accuracy: Math.round(c.accuracy * 100) / 100,
        });
      }
    }
    return ghosts;
  }

  /** A brand-new racer whose first race is someone else's lobby came from a link. */
  private async noteArrival(raceId: string, userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true, isGuest: true },
    });
    if (user && Date.now() - user.createdAt.getTime() < NEW_RACER_MS) {
      this.growth.record('link_arrival', {
        userId,
        raceId,
        meta: { guest: user.isGuest },
      });
    }
  }

  /** Turns down an invitation: you're no longer on the race's invite list. */
  async declineInvite(raceId: string, userId: string) {
    const race = await this.prisma.race.findUnique({ where: { id: raceId } });
    if (!race || !race.invitedUsers.includes(userId)) return;
    await this.prisma.race.update({
      where: { id: raceId },
      data: { invitedUsers: race.invitedUsers.filter(id => id !== userId) },
    });
    this.events.emit('state', raceId);
  }

  /** Leaving a race that hasn't started frees the slot (the host stays). */
  async leave(raceId: string, userId: string): Promise<void> {
    const race = await this.findRace(raceId);
    if (race.status !== RaceStatus.WAITING || race.userId === userId) return;
    if (!race.participants.includes(userId)) return;
    await this.prisma.race.update({
      where: { id: raceId },
      data: { participants: race.participants.filter(id => id !== userId) },
    });
    this.events.emit('state', raceId);
  }

  async start(raceId: string, userId: string): Promise<RaceState> {
    const race = await this.findRace(raceId);
    if (race.grandPrixDate) {
      throw new ForbiddenException('The Grand Prix runs itself');
    }
    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can start this race');
    }
    // Quick races fill empty seats with ghosts, so one racer is enough.
    if (!race.quick && race.participants.length < 2) {
      throw new BadRequestException('At least two racers are needed to start');
    }
    return this.beginCountdown(race);
  }

  /** WAITING → COUNTDOWN (quick races get their ghosts here). */
  private async beginCountdown(race: Race): Promise<RaceState> {
    const raceId = race.id;
    const ghosts = race.quick
      ? await this.pickGhosts(race, QUICK_RACE_SIZE - race.participants.length)
      : [];
    const { countdownMs, msPerWord, minDurationMs, maxDurationMs } =
      this.raceConfig;
    const startTime = new Date(Date.now() + countdownMs);
    const duration = Math.min(
      maxDurationMs,
      Math.max(minDurationMs, race.subMode * msPerWord),
    );
    const endsAt = new Date(startTime.getTime() + duration);

    const { count } = await this.prisma.race.updateMany({
      where: { id: raceId, status: RaceStatus.WAITING },
      data: {
        status: RaceStatus.COUNTDOWN,
        startTime,
        startedAt: startTime,
        endsAt,
        ...(ghosts.length
          ? { ghosts: ghosts as unknown as Prisma.InputJsonValue }
          : {}),
      },
    });
    if (!count) throw new BadRequestException('Race has already started');
    telemetry.raceStarted(kindOf(race));

    const updated = await this.findRace(raceId);
    this.schedule(updated);
    this.events.emit('state', raceId);
    return this.buildState(updated);
  }

  /** Live progress; validated and broadcast, never persisted. */
  async reportProgress(raceId: string, userId: string, position: number) {
    const race = await this.liveRace(raceId);
    if (!race || !race.racers.has(userId)) return;
    const elapsed = Date.now() - race.startTime.getTime();
    // Can't be ahead of the speed cap; going back is a correction.
    const clamped = Math.min(
      this.trackFor(raceId, userId).report(
        position,
        elapsed,
        this.raceConfig.maxWpm,
      ),
      race.length,
    );
    this.progressFor(raceId).set(userId, clamped);
    const wpm = this.liveWpm(clamped, race.startTime);
    this.events.emit('progress', raceId, userId, clamped, wpm);
  }

  /**
   * What progress checks need about a running race, kept in memory while it
   * runs (racers can't change after the start), so 50 racers reporting
   * several times a second don't each hit the database.
   */
  private async liveRace(raceId: string) {
    const cached = this.live.get(raceId);
    if (cached) return cached;
    const race = await this.findRace(raceId);
    if (race.status !== RaceStatus.RUNNING) return null;
    const entry = {
      length: Array.from(race.text).length,
      startTime: race.startTime,
      racers: new Set(race.participants),
    };
    this.live.set(raceId, entry);
    return entry;
  }

  /**
   * Records a finish. Time, speed and accuracy are computed on the server
   * from its own clock and the submitted text; the client's numbers are
   * never trusted.
   */
  async finish(
    raceId: string,
    userId: string,
    typedText: string,
    mistakes = 0,
    clientElapsedMs?: number,
  ): Promise<RaceState> {
    const now = Date.now();
    const race = await this.findRace(raceId);
    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('You are not racing in this race');
    }
    if (race.status !== RaceStatus.RUNNING || now < race.startTime.getTime()) {
      throw new BadRequestException('Race is not running');
    }
    if (race.endsAt && now > race.endsAt.getTime() + DEADLINE_GRACE_MS) {
      throw new BadRequestException('Race time is over');
    }

    const target = Array.from(race.text);
    const typed = Array.from(typedText);
    if (typed.length !== target.length) {
      throw new BadRequestException('Finish the whole text before submitting');
    }
    const completionTime = completionTimeOf(
      now - race.startTime.getTime(),
      clientElapsedMs,
    );
    const raw = typed.length / 5 / (completionTime / 60_000);
    if (raw > this.raceConfig.maxWpm) {
      telemetry.raceFinishRejected('implausible');
      throw new BadRequestException('Result rejected as implausible');
    }
    // The server saw at least this many corrections, whatever the client says.
    const track = this.trackFor(raceId, userId);
    const made = Math.max(mistakes, track.corrections);
    track.finish(target.length, completionTime);
    const result = scoreFinish(target, typed, made, completionTime);

    try {
      await this.prisma.raceResult.create({
        data: {
          raceId,
          userId,
          completionTime,
          wordsTyped: race.subMode,
          wpm: result.wpm,
          accuracy: result.accuracy,
          score: result.score,
          mistakes: made,
          timeline: track.timeline,
          rank: 0,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('You already finished this race');
      }
      throw error;
    }

    this.progressFor(raceId).set(userId, target.length);
    this.events.emit('progress', raceId, userId, target.length, result.wpm);
    if (!(await this.finalizeIfDone(raceId))) {
      this.events.emit('state', raceId);
    }
    return this.getState(raceId, userId);
  }

  // ------------------------------------------------------------------ presence

  connected(raceId: string, userId: string) {
    const users = this.presence.get(raceId) ?? new Map<string, number>();
    users.set(userId, (users.get(userId) ?? 0) + 1);
    this.presence.set(raceId, users);
  }

  async disconnected(raceId: string, userId: string) {
    const users = this.presence.get(raceId);
    if (!users) return;
    const remaining = (users.get(userId) ?? 1) - 1;
    if (remaining > 0) {
      users.set(userId, remaining);
      return;
    }
    users.delete(userId);
    this.events.emit('state', raceId);
    // A racer who left mid-race shouldn't hold everyone else up, but give a
    // reloading browser a moment to reconnect first.
    setTimeout(() => {
      if (this.isConnected(raceId, userId)) return;
      void inSpan('race.finalize-after-disconnect', { 'race.id': raceId }, () =>
        this.finalizeIfDone(raceId),
      ).catch(error => {
        if (error instanceof NotFoundException) return; // race was deleted
        this.timerFailed(raceId, 'Finalizing race failed')(error);
      });
    }, this.raceConfig.reconnectGraceMs).unref();
  }

  private isConnected(raceId: string, userId: string) {
    return (this.presence.get(raceId)?.get(userId) ?? 0) > 0;
  }

  // --------------------------------------------------------------- finishing

  /** Ends the race once nobody who is still connected is left typing. */
  private async finalizeIfDone(raceId: string): Promise<boolean> {
    const race = await this.findRace(raceId);
    if (race.status !== RaceStatus.RUNNING) return false;
    const finished = new Set(
      (
        await this.prisma.raceResult.findMany({
          where: { raceId },
          select: { userId: true },
        })
      ).map(r => r.userId),
    );
    const stillRacing = race.participants.filter(
      id => !finished.has(id) && this.isConnected(raceId, id),
    );
    if (finished.size === 0 || stillRacing.length > 0) return false;
    return this.finalize(raceId);
  }

  /**
   * Ranks finishers by time, records everyone else as did-not-finish, awards
   * XP/badges and closes the race. Safe to call concurrently: only the call
   * that flips the status does the work.
   */
  async finalize(raceId: string): Promise<boolean> {
    let participants: string[] = [];
    let finished: { kind: RaceKind; startedAt: number } | undefined;
    const done = await this.prisma.$transaction(async tx => {
      const { count } = await tx.race.updateMany({
        where: { id: raceId, status: RaceStatus.RUNNING },
        data: { status: RaceStatus.FINISHED, isFinished: true },
      });
      if (!count) return false;

      const race = await tx.race.findUniqueOrThrow({ where: { id: raceId } });
      participants = race.participants;
      finished = { kind: kindOf(race), startedAt: race.startTime.getTime() };
      // The winner is decided by the race's rule (see race-scoring.ts).
      const finishers = await tx.raceResult.findMany({
        where: { raceId, completionTime: { not: null } },
        orderBy: [{ completionTime: 'asc' }, { id: 'asc' }],
      });
      const textLength = Array.from(race.text).length;
      const elapsed = Math.max(1, Date.now() - race.startTime.getTime());
      const progress = this.progressFor(raceId);

      // Ghosts race on their recording: they finish when it says, if that's
      // before the deadline, and are scored by the same rule as everyone.
      // They're ranked but nothing is saved for the typist they replay.
      const ghosts = ghostsOf(race);
      const deadline = race.endsAt
        ? race.endsAt.getTime() - race.startTime.getTime()
        : elapsed;
      const ghostRows = ghosts.map(g => {
        const finishMs = ghostFinishMs(g, textLength);
        const accuracy = g.accuracy ?? DEFAULT_GHOST_ACCURACY;
        const done = finishMs !== null && finishMs <= deadline;
        const wpm = done
          ? round(textLength / 5 / (Math.max(1, finishMs) / 60_000))
          : ghostWpm(ghostPosition(g, deadline, textLength), deadline);
        return {
          ghost: g,
          done,
          id: g.id,
          wpm,
          accuracy,
          score: round(wpm * (accuracy / 100) ** 2),
          completionTime: done ? finishMs : 0,
          position: ghostPosition(g, done ? finishMs : deadline, textLength),
        };
      });

      type Entry = {
        id: string;
        human: boolean;
        wpm: number;
        accuracy: number;
        score: number;
        completionTime: number;
        resultId?: string;
      };
      const ranked = rankFinishers<Entry>(
        race.winRule as WinRuleId,
        [
          ...finishers.map(r => ({
            id: r.userId,
            human: true,
            wpm: r.wpm,
            accuracy: r.accuracy,
            score: r.score,
            completionTime: r.completionTime ?? 0,
            resultId: r.id,
          })),
          ...ghostRows
            .filter(g => g.done)
            .map(g => ({
              id: g.id,
              human: false,
              wpm: g.wpm,
              accuracy: g.accuracy,
              score: g.score,
              completionTime: g.completionTime,
            })),
        ],
        race.minAccuracy,
      );
      const finishedIds = new Set(finishers.map(r => r.userId));
      // Everyone who didn't finish, humans and ghosts, by how far they got.
      const dnfAll = [
        ...race.participants
          .filter(id => !finishedIds.has(id))
          .map(id => ({ id, human: true, position: progress.get(id) ?? 0 })),
        ...ghostRows
          .filter(g => !g.done)
          .map(g => ({ id: g.id, human: false, position: g.position })),
      ].sort((a, b) => b.position - a.position);
      const dnf = dnfAll.filter(r => r.human);
      const rankOf = new Map<string, number>([
        ...ranked.map((r, i) => [r.id, i + 1] as const),
        ...dnfAll.map((r, i) => [r.id, ranked.length + i + 1] as const),
      ]);

      // Winning takes an opponent (another racer or a ghost).
      const contested = race.participants.length + ghosts.length >= 2;
      for (const entry of ranked) {
        if (!entry.human) continue;
        const rank = rankOf.get(entry.id);
        await tx.raceResult.update({
          where: { id: entry.resultId },
          data: { rank, isWinner: contested && rank === 1 },
        });
      }
      if (ghosts.length) {
        const placed = ghostRows.map(g => ({
          ...g.ghost,
          result: {
            rank: rankOf.get(g.id),
            wpm: g.wpm,
            accuracy: g.done ? g.accuracy : 0,
            score: g.done ? g.score : 0,
            completionTime: g.done ? g.completionTime : null,
          },
        }));
        await tx.race.update({
          where: { id: raceId },
          data: { ghosts: placed as unknown as Prisma.InputJsonValue },
        });
      }
      for (const racer of dnf) {
        await tx.raceResult.create({
          data: {
            raceId,
            userId: racer.id,
            completionTime: null,
            wordsTyped: Math.floor(
              (racer.position / Math.max(1, textLength)) * race.subMode,
            ),
            wpm: round(this.liveWpm(racer.position, race.startTime, elapsed)),
            accuracy: 0,
            rank: rankOf.get(racer.id),
          },
        });
      }
      for (const userId of race.participants) {
        await this.progressService.refreshWithin(tx, userId);
      }

      const total = race.participants.length + ghosts.length;
      // Rating: every account racer against every other (never ghosts or
      // guests). DNFs rank below finishers, as in the standings.
      const rated = await tx.user.findMany({
        where: { id: { in: race.participants }, isGuest: false },
        select: {
          id: true,
          raceRating: true,
          ratedRaces: true,
          peakRating: true,
        },
      });
      const changes = ratingChanges(
        rated.map(u => ({
          id: u.id,
          rating: u.raceRating,
          races: u.ratedRaces,
          rank: rankOf.get(u.id) ?? total,
        })),
      );
      const ratingNote = new Map<string, string>();
      const moments: {
        userId: string;
        kind: 'rating_placed' | 'rating_peak';
        title: string;
        description: string;
      }[] = [];
      for (const u of rated) {
        const change = changes.get(u.id);
        if (change === undefined) continue;
        const after = u.raceRating + change;
        const races = u.ratedRaces + 1;
        // A best only counts once placed; the placement race is its own news.
        const newPeak = races > PLACEMENT_RACES && after > u.peakRating;
        if (races === PLACEMENT_RACES) {
          moments.push({
            userId: u.id,
            kind: 'rating_placed',
            title: `You're rated: ${after}`,
            description:
              'Five races in, you are on the race rating board. See where you stand.',
          });
        } else if (newPeak) {
          moments.push({
            userId: u.id,
            kind: 'rating_peak',
            title: `New best rating: ${after}`,
            description: `Up from ${u.peakRating}. See where you stand on the board.`,
          });
        }
        await tx.user.update({
          where: { id: u.id },
          data: {
            raceRating: after,
            ratedRaces: { increment: 1 },
            peakRating: Math.max(u.peakRating, after),
          },
        });
        await tx.raceResult.updateMany({
          where: { raceId, userId: u.id },
          data: {
            ratingBefore: u.raceRating,
            ratingChange: change,
            ratedRaces: races,
            newPeak,
          },
        });
        ratingNote.set(
          u.id,
          ` Rating ${after} (${change >= 0 ? '+' : ''}${change}).`,
        );
      }
      const ordered = [...finishers.map(r => r.userId), ...dnf.map(r => r.id)];
      await tx.notification.createMany({
        data: ordered.map(userId => {
          const finished = finishedIds.has(userId);
          const index = (rankOf.get(userId) ?? total) - 1;
          return {
            userId,
            title: !finished
              ? 'Race over'
              : index === 0 && contested
                ? `You won "${race.name}"!`
                : `You finished ${ordinal(index + 1)} of ${total}`,
            description:
              (finished
                ? `"${race.name}" is over. See the full standings.`
                : `"${race.name}" ended before you crossed the line.`) +
              (ratingNote.get(userId) ?? ''),
            type:
              index === 0 && contested
                ? NotificationType.SUCCESS
                : NotificationType.INFO,
            kind: !finished
              ? 'race_dnf'
              : index === 0 && contested
                ? 'race_won'
                : index < 3
                  ? 'race_podium'
                  : 'race_finished',
            targetUrl: `/typing/race/${raceId}`,
          };
        }),
      });
      if (moments.length) {
        await tx.notification.createMany({
          data: moments.map(m => ({
            ...m,
            type: NotificationType.SUCCESS,
            targetUrl: '/leaderboard?board=races',
          })),
        });
      }
      return true;
    });

    if (done && finished) {
      telemetry.raceFinished(
        finished.kind,
        Math.max(0, Date.now() - finished.startedAt) / 1000,
      );
    }
    if (done) {
      this.forget(raceId);
      this.events.emit('state', raceId);
      this.notifications.ping(participants);
    }
    return done;
  }

  private forget(raceId: string) {
    this.clearTimers(raceId);
    this.progress.delete(raceId);
    this.tracks.delete(raceId);
    this.live.delete(raceId);
  }

  /**
   * Creates (once) a new lobby with the same settings and a fresh text,
   * hosted by whoever asked, with the other racers invited. Everyone still in
   * the old room sees `rematchId` in the next state and can jump across.
   */
  async rematch(raceId: string, userId: string): Promise<RaceState> {
    const race = await this.findRace(raceId);
    if (race.grandPrixDate) {
      throw new ForbiddenException('The Grand Prix runs itself');
    }
    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can start a rematch');
    }
    if (race.status !== RaceStatus.FINISHED) {
      throw new BadRequestException('The race is not over yet');
    }
    if (race.rematchId) return this.snapshot(race.rematchId);

    const created = await this.create(
      {
        name: race.name.endsWith('(rematch)')
          ? race.name
          : `${race.name.slice(0, 50)} (rematch)`,
        description: race.description ?? undefined,
        subMode: race.subMode,
        language: race.language,
        hasNumbers: race.hasNumbers,
        hasPunctuation: race.hasPunctuation,
        isPublic: race.isPublic,
        winRule: race.winRule,
        minAccuracy: race.minAccuracy,
        template: race.template ?? undefined,
        invitedUsers: race.participants.filter(id => id !== userId),
      },
      userId,
      { rematch: true },
    );
    // Only the first rematch request wins; later ones join that lobby.
    const { count } = await this.prisma.race.updateMany({
      where: { id: raceId, rematchId: null },
      data: { rematchId: created.id },
    });
    if (!count) {
      await this.prisma.race.delete({ where: { id: created.id } });
      const winner = await this.findRace(raceId);
      return this.snapshot(winner.rematchId!);
    }
    this.events.emit('state', raceId);
    return created;
  }

  // ------------------------------------------------------------- history/chat

  /**
   * The races page heartbeat: what's open, what's running, who's connected
   * and the latest winners.
   */
  async pulse() {
    const [open, racing, finished] = await Promise.all([
      this.prisma.race.count({
        where: {
          isPublic: true,
          status: RaceStatus.WAITING,
          createdAt: { gte: new Date(Date.now() - STALE_LOBBY_MS) },
        },
      }),
      this.prisma.race.count({
        where: {
          status: { in: [RaceStatus.COUNTDOWN, RaceStatus.RUNNING] },
        },
      }),
      this.prisma.race.findMany({
        where: { status: RaceStatus.FINISHED, isPublic: true },
        orderBy: { startTime: 'desc' },
        take: 8,
        select: {
          id: true,
          name: true,
          startTime: true,
          participants: true,
          RaceResult: {
            where: { isWinner: true },
            select: { userId: true, wpm: true, completionTime: true },
          },
        },
      }),
    ]);
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const [racesToday, fastest] = await Promise.all([
      this.prisma.race.count({
        where: { status: RaceStatus.FINISHED, startTime: { gte: dayStart } },
      }),
      this.prisma.raceResult.findFirst({
        where: {
          completionTime: { not: null },
          race: { startTime: { gte: dayStart } },
        },
        orderBy: { wpm: 'desc' },
        select: { wpm: true, userId: true },
      }),
    ]);
    const online = new Set<string>();
    for (const users of this.presence.values()) {
      for (const [id, count] of users) if (count > 0) online.add(id);
    }
    const winners = await this.profiles(
      finished.flatMap(r => r.RaceResult.map(w => w.userId)),
    );
    return {
      open,
      racing,
      racersOnline: online.size,
      racesToday,
      fastestToday: fastest
        ? {
            wpm: fastest.wpm,
            racer: (await this.profiles([fastest.userId])).get(fastest.userId),
          }
        : null,
      recent: finished
        .filter(r => r.RaceResult.length)
        .map(r => ({
          raceId: r.id,
          name: r.name,
          racers: r.participants.length,
          at: r.startTime.toISOString(),
          winner: winners.get(r.RaceResult[0].userId),
          wpm: r.RaceResult[0].wpm,
        })),
    };
  }

  async historyFor(userId: string, limit: number) {
    const results = await this.prisma.raceResult.findMany({
      where: { userId },
      include: {
        race: {
          select: {
            id: true,
            name: true,
            participants: true,
            subMode: true,
            createdAt: true,
          },
        },
      },
      orderBy: { race: { createdAt: 'desc' } },
      take: limit,
    });
    return results.map(({ race, ...result }) => ({
      ...result,
      race: {
        id: race.id,
        name: race.name,
        subMode: race.subMode,
        racers: race.participants.length,
        createdAt: race.createdAt,
      },
    }));
  }

  /** A racer changed their name or avatar: refresh lobbies they wait in. */
  /**
   * Sets (or clears, with an empty name) what a racer is called in one
   * race. Their profile name doesn't change.
   */
  async setRaceName(raceId: string, userId: string, name: string) {
    const race = await this.findRace(raceId);
    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('Join the race to pick a name in it');
    }
    if (
      race.status !== RaceStatus.WAITING &&
      race.status !== RaceStatus.COUNTDOWN
    ) {
      throw new BadRequestException(
        'Names can only change before the race starts',
      );
    }
    const names = { ...racerNamesOf(race) };
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (clean) names[userId] = clean;
    else delete names[userId];
    const updated = await this.prisma.race.update({
      where: { id: raceId },
      data: { racerNames: names },
    });
    this.events.emit('state', raceId);
    return this.buildState(updated);
  }

  async racerUpdated(userId: string) {
    const lobbies = await this.prisma.race.findMany({
      where: { status: 'WAITING', participants: { has: userId } },
      select: { id: true },
    });
    for (const { id } of lobbies) this.events.emit('state', id);
  }

  async messages(raceId: string, userId: string) {
    const race = await this.findVisible(raceId, userId);
    const messages = await this.prisma.message.findMany({
      where: { raceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const names = await this.profiles(
      [...new Set(messages.map(m => m.senderId))],
      race,
    );
    return messages.reverse().map(m => ({
      ...m,
      displayName: names.get(m.senderId)?.displayName ?? 'Racer',
    }));
  }

  async postMessage(raceId: string, userId: string, content: string) {
    const race = await this.findVisible(raceId, userId);
    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('Join the race to chat');
    }
    const message = await this.prisma.message.create({
      data: { raceId, senderId: userId, content },
    });
    const names = await this.profiles([userId], race);
    return {
      ...message,
      displayName: names.get(userId)?.displayName ?? 'Racer',
    };
  }

  // ------------------------------------------------------------------ helpers

  private async findRace(id: string): Promise<Race> {
    const race = await this.prisma.race.findUnique({ where: { id } });
    if (!race) throw new NotFoundException('Race not found');
    return race;
  }

  private async findVisible(id: string, userId: string): Promise<Race> {
    // Private races are unlisted: never in lists, but anyone with the link
    // (the race id) can open and join, guests included.
    void userId;
    return this.findRace(id);
  }

  private progressFor(raceId: string) {
    let map = this.progress.get(raceId);
    if (!map) {
      map = new Map();
      this.progress.set(raceId, map);
    }
    return map;
  }

  private trackFor(raceId: string, userId: string) {
    let racers = this.tracks.get(raceId);
    if (!racers) {
      racers = new Map();
      this.tracks.set(raceId, racers);
    }
    let track = racers.get(userId);
    if (!track) {
      track = new ProgressTrack();
      racers.set(userId, track);
    }
    return track;
  }

  private liveWpm(position: number, startTime: Date, elapsedMs?: number) {
    const elapsed = elapsedMs ?? Date.now() - startTime.getTime();
    return elapsed > 0 ? round(position / 5 / (elapsed / 60_000)) : 0;
  }

  /**
   * Racers' public profiles. With `race`, a name chosen for that race
   * replaces the profile name (which is kept in `profileName`).
   */
  private async profiles(
    ids: string[],
    race?: Pick<Race, 'racerNames'>,
  ): Promise<Map<string, Profile>> {
    const named = racerNamesOf(race);
    const [rows, raced] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          username: true,
          isGuest: true,
          raceRating: true,
          ratedRaces: true,
          UserData: {
            select: {
              displayName: true,
              avatar: true,
              personalBest: true,
              xp: true,
            },
          },
        },
      }),
      this.prisma.raceResult.groupBy({
        by: ['userId', 'isWinner'],
        where: { userId: { in: ids }, completionTime: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const tally = new Map<string, { races: number; wins: number }>();
    for (const r of raced) {
      const t = tally.get(r.userId) ?? { races: 0, wins: 0 };
      t.races += r._count._all;
      if (r.isWinner) t.wins += r._count._all;
      tally.set(r.userId, t);
    }
    const map = new Map<string, Profile>();
    for (const id of ids) {
      const row = rows.find(r => r.id === id);
      const profileName =
        row?.UserData?.displayName || row?.username || 'Anonymous';
      map.set(id, {
        id,
        username: row?.username ?? '',
        displayName: named[id] || profileName,
        ...(named[id] && named[id] !== profileName ? { profileName } : {}),
        avatar: row?.UserData?.avatar || '',
        bestWpm: Math.round(row?.UserData?.personalBest ?? 0),
        xp: row?.UserData?.xp ?? 0,
        races: tally.get(id)?.races ?? 0,
        wins: tally.get(id)?.wins ?? 0,
        guest: row?.isGuest ?? false,
        rating: row && !row.isGuest ? row.raceRating : null,
        ...(row && !row.isGuest && isProvisional(row.ratedRaces)
          ? { provisional: true }
          : {}),
      });
    }
    return map;
  }

  private async buildState(race: Race): Promise<RaceState> {
    const results = await this.prisma.raceResult.findMany({
      where: { raceId: race.id },
      orderBy: [{ rank: 'asc' }, { completionTime: 'asc' }],
    });
    const profiles = await this.profiles(
      [...new Set([race.userId, ...race.participants])],
      race,
    );
    const finished = new Map(results.map(r => [r.userId, r]));
    const progress = this.progress.get(race.id);
    const textLength = Array.from(race.text).length;
    const started =
      race.status !== RaceStatus.WAITING &&
      race.status !== RaceStatus.CANCELLED;

    // Ghosts run on the race clock until it ends (the last finish, or the
    // deadline if nobody finished).
    const ghosts = started ? ghostsOf(race) : [];
    const lastFinish = Math.max(0, ...results.map(r => r.completionTime ?? 0));
    const ghostClock =
      race.status === RaceStatus.RUNNING || race.status === RaceStatus.COUNTDOWN
        ? Date.now() - race.startTime.getTime()
        : lastFinish ||
          (race.endsAt ? race.endsAt.getTime() - race.startTime.getTime() : 0);
    const ghostFinish = new Map(
      ghosts.map(g => [g.id, ghostFinishMs(g, textLength)]),
    );

    // Finishing order on the track (ghosts included) is known as soon as
    // people cross the line. Official ranks come from results (no ghosts).
    const place = new Map(
      [
        ...results
          .filter(r => r.completionTime != null)
          .map(r => ({ id: r.userId, ms: r.completionTime })),
        ...ghosts
          .map(g => ({ id: g.id, ms: ghostFinish.get(g.id) }))
          .filter(g => g.ms != null && g.ms <= ghostClock),
      ]
        .sort((a, b) => a.ms - b.ms)
        .map((r, index) => [r.id, index + 1]),
    );

    return {
      id: race.id,
      name: race.name,
      description: race.description,
      status: race.status,
      subMode: race.subMode,
      language: race.language,
      hasNumbers: race.hasNumbers,
      hasPunctuation: race.hasPunctuation,
      isPublic: race.isPublic,
      winRule: race.winRule,
      minAccuracy: race.minAccuracy,
      template: race.template,
      text: started ? race.text : '',
      host: profiles.get(race.userId),
      invitedUsers: race.invitedUsers,
      participants: race.participants
        .map(id => {
          const result = finished.get(id);
          const position =
            result?.completionTime != null
              ? textLength
              : (progress?.get(id) ?? 0);
          return {
            ...profiles.get(id),
            place: place.get(id) ?? null,
            position,
            wpm:
              result?.wpm ??
              (race.status === RaceStatus.RUNNING
                ? this.liveWpm(position, race.startTime)
                : 0),
            finished: result?.completionTime != null,
            connected: this.isConnected(race.id, id),
          };
        })
        .concat(
          ghosts.map(g => {
            const position = ghostPosition(g, ghostClock, textLength);
            return {
              id: g.id,
              username: g.username,
              displayName: g.displayName,
              avatar: g.avatar,
              bestWpm: 0,
              xp: 0,
              races: 0,
              wins: 0,
              guest: false,
              rating: null,
              ghost: true,
              place: place.get(g.id) ?? null,
              position,
              wpm: ghostWpm(position, Math.max(1, ghostClock)),
              finished: place.has(g.id),
              connected: true,
            };
          }),
        ),
      startTime: started ? race.startTime.toISOString() : null,
      endsAt: race.endsAt?.toISOString() ?? null,
      serverTime: new Date().toISOString(),
      results: results
        .map(r => ({
          userId: r.userId,
          username: profiles.get(r.userId)?.username ?? '',
          displayName: profiles.get(r.userId)?.displayName ?? 'Anonymous',
          avatar: profiles.get(r.userId)?.avatar ?? '',
          guest: profiles.get(r.userId)?.guest ?? false,
          rank: r.rank,
          wpm: r.wpm,
          accuracy: r.accuracy,
          completionTime: r.completionTime,
          isWinner: r.isWinner,
          score: r.score,
          mistakes: r.mistakes,
          ratingChange: r.ratingChange,
          rating:
            r.ratingBefore === null || r.ratingChange === null
              ? null
              : r.ratingBefore + r.ratingChange,
          ratedRaces: r.ratedRaces,
          newPeak: r.newPeak,
        }))
        .concat(
          ghostsOf(race)
            .filter(g => g.result)
            .map(g => ({
              userId: g.id,
              ghost: true,
              username: g.username,
              displayName: g.displayName,
              avatar: g.avatar,
              guest: false,
              rank: g.result.rank,
              wpm: g.result.wpm,
              accuracy: g.result.accuracy,
              completionTime: g.result.completionTime,
              isWinner: false,
              score: g.result.score,
              mistakes: 0,
              ratingChange: null,
              rating: null,
              ratedRaces: null,
              newPeak: false,
            })),
        )
        .sort((a, b) => a.rank - b.rank),
      rematchId: race.rematchId,
      quick: race.quick,
      quickStartAt: race.quickStartAt?.toISOString() ?? null,
      grandPrix: race.grandPrixDate,
      createdAt: race.createdAt.toISOString(),
    };
  }
}

/** Names racers picked for one race ({ userId: name }). */
function racerNamesOf(race?: Pick<Race, 'racerNames'>): Record<string, string> {
  const names = race?.racerNames;
  return names && typeof names === 'object' && !Array.isArray(names)
    ? (names as Record<string, string>)
    : {};
}

/** The ghosts stored on a race (none for ordinary races). */
function ghostsOf(race: Race): Ghost[] {
  return Array.isArray(race.ghosts) ? (race.ghosts as unknown as Ghost[]) : [];
}

export function ordinal(n: number) {
  const suffix =
    n % 100 >= 11 && n % 100 <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ??
        'th');
  return `${n}${suffix}`;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
