import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Task, TimerSession } from '../../shared/entities';
import { TimerSessionStatus } from '../../shared/entities/timer-session.entity';
import {
  TASKS_CHANGED_EVENT,
  UserEventsPort,
} from '../events/domain/user-events.port';
import { NotificationPort } from './domain/notification.port';
import { TaskRepositoryPort } from './domain/task-repository.port';
import { TimerSessionRepositoryPort } from './domain/timer-session-repository.port';
import { TimerCommandDto } from './dto/timer-command.dto';
import { TaskService } from './task.service';

/** Имя SSE-события обновления состояния помодоро-таймера. */
export const TIMER_UPDATED_EVENT = 'timer.updated';

/** Настройки циклов помодоро в снимке таймера. */
export interface TimerSettingsSnapshot {
  pomodoroTime: number;
  breakTime: number;
  longBreakTime: number;
  longBreakInterval: number;
  countPomodoro: number;
}

/** Авторитетный снимок состояния помодоро-таймера пользователя. */
export interface TimerSnapshot {
  sessionId: string | null;
  revision: number;
  serverNow: string;
  status: TimerSessionStatus;
  taskId: string | null;
  phase: number;
  phaseDurationMs: number;
  remainingMs: number | null;
  expiresAt: string | null;
  settings: TimerSettingsSnapshot | null;
}

const DEFAULT_SETTINGS: TimerSettingsSnapshot = {
  pomodoroTime: 25,
  breakTime: 5,
  longBreakTime: 15,
  longBreakInterval: 4,
  countPomodoro: 10,
};

interface SideEffects {
  notificationText?: string;
  emitTimerUpdated?: { revision: number; originClientId?: string };
  emitTasksChanged?: { originClientId?: string };
}

function settingsFromTask(task: Task | null | undefined): TimerSettingsSnapshot {
  const cfg = task?.pomodoroConfig;
  if (!cfg) return { ...DEFAULT_SETTINGS };
  return {
    pomodoroTime: cfg.pomodoroDuration,
    breakTime: cfg.shortBreak,
    longBreakTime: cfg.longBreak,
    longBreakInterval: cfg.longBreakInterval,
    countPomodoro: cfg.pomodoroCount,
  };
}

function phaseDurationMs(
  phase: number,
  settings: TimerSettingsSnapshot,
): number {
  if (phase <= 0) return 0;
  if (phase % 2 === 1) return settings.pomodoroTime * 60_000;
  const pomodoroNumber = phase / 2;
  if (pomodoroNumber % settings.longBreakInterval === 0) {
    return settings.longBreakTime * 60_000;
  }
  return settings.breakTime * 60_000;
}

function buildSnapshot(
  session: TimerSession | null,
  now: Date,
): TimerSnapshot {
  if (!session || session.status === 'idle') {
    return {
      sessionId: session?.id ?? null,
      revision: session?.revision ?? 0,
      serverNow: now.toISOString(),
      status: 'idle',
      taskId: null,
      phase: 0,
      phaseDurationMs: 0,
      remainingMs: null,
      expiresAt: null,
      settings: null,
    };
  }

  const settings = settingsFromTask(session.task);
  const duration =
    session.phaseDurationMs > 0
      ? session.phaseDurationMs
      : phaseDurationMs(session.phase, settings);

  return {
    sessionId: session.id,
    revision: session.revision,
    serverNow: now.toISOString(),
    status: session.status,
    taskId: session.taskId,
    phase: session.phase,
    phaseDurationMs: duration,
    remainingMs: session.status === 'paused' ? session.remainingMs : null,
    expiresAt:
      session.status === 'running' && session.expiresAt
        ? session.expiresAt.toISOString()
        : null,
    settings,
  };
}

@Injectable()
export class TimerSessionService {
  constructor(
    private readonly timerRepo: TimerSessionRepositoryPort,
    private readonly taskRepo: TaskRepositoryPort,
    private readonly taskService: TaskService,
    private readonly notification: NotificationPort,
    private readonly events: UserEventsPort,
  ) {}

  /**
   * Возвращает актуальный снимок таймера пользователя.
   * Если активная фаза уже истекла на момент запроса, атомарно фиксирует
   * завершение и начисление помодоро до возврата ответа.
   */
  async getSnapshot(userId: number, now = new Date()): Promise<TimerSnapshot> {
    const effects: SideEffects = {};
    const snapshot = await this.timerRepo.exclusive(async () => {
      const session = await this.loadNormalizedSession(userId, effects);
      if (session) {
        await this.settleIfExpired(session, now, effects);
      }
      return buildSnapshot(session, now);
    });

    await this.flushSideEffects(userId, effects);
    return snapshot;
  }

  /**
   * Выполняет атомарную команду управления таймером (`start`, `pause`, `resume`, `finish`, `stop`)
   * с проверкой ревизии и идемпотентностью по `commandId`.
   */
  async executeCommand(
    userId: number,
    dto: TimerCommandDto,
    originClientId?: string,
    now = new Date(),
  ): Promise<TimerSnapshot> {
    const effects: SideEffects = {};
    let conflictError: ConflictException | null = null;

    const snapshot = await this.timerRepo.exclusive(async () => {
      let session = await this.loadNormalizedSession(userId, effects);

      if (dto.commandId && session && session.lastCommandId === dto.commandId) {
        return buildSnapshot(session, now);
      }

      if (session) {
        await this.settleIfExpired(session, now, effects);
      }

      const currentRevision = session?.revision ?? 0;
      if (
        dto.expectedRevision !== undefined &&
        dto.expectedRevision !== currentRevision
      ) {
        conflictError = new ConflictException({
          message: 'Timer revision mismatch',
          snapshot: buildSnapshot(session, now),
        });
        return buildSnapshot(session, now);
      }

      switch (dto.type) {
        case 'start': {
          if (!dto.taskId) {
            throw new BadRequestException('taskId is required for start');
          }
          const task = await this.taskRepo.findById(dto.taskId, userId);
          if (!task) {
            throw new NotFoundException(`Task #${dto.taskId} not found`);
          }
          const settings = settingsFromTask(task);
          const duration = phaseDurationMs(1, settings);
          const expiresAt = new Date(now.getTime() + duration);

          if (!session) {
            session = this.timerRepo.create({
              userId,
              revision: 0,
            });
          }

          session.taskId = task.id;
          session.task = task;
          session.status = 'running';
          session.phase = 1;
          session.phaseDurationMs = duration;
          session.remainingMs = null;
          session.lastStartTime = now.getTime();
          session.countTimeAfterPause = null;
          session.expiresAt = expiresAt;
          session.isActive = true;
          session.revision = currentRevision + 1;
          session.lastCommandId = dto.commandId ?? null;

          const saved = await this.timerRepo.save(session);
          saved.task = task;
          effects.emitTimerUpdated = {
            revision: saved.revision,
            originClientId,
          };
          return buildSnapshot(saved, now);
        }

        case 'pause': {
          if (!session || session.status !== 'running' || !session.expiresAt) {
            conflictError = new ConflictException({
              message: 'Timer is not running',
              snapshot: buildSnapshot(session, now),
            });
            return buildSnapshot(session, now);
          }

          const remaining = Math.max(
            0,
            session.expiresAt.getTime() - now.getTime(),
          );
          session.status = 'paused';
          session.remainingMs = remaining;
          session.countTimeAfterPause = Math.ceil(remaining / 1000);
          session.lastStartTime = null;
          session.expiresAt = null;
          session.isActive = false;
          session.revision = currentRevision + 1;
          session.lastCommandId = dto.commandId ?? null;

          const saved = await this.timerRepo.save(session);
          saved.task = session.task;
          effects.emitTimerUpdated = {
            revision: saved.revision,
            originClientId,
          };
          return buildSnapshot(saved, now);
        }

        case 'resume': {
          if (!session || session.status !== 'paused') {
            conflictError = new ConflictException({
              message: 'Timer is not paused',
              snapshot: buildSnapshot(session, now),
            });
            return buildSnapshot(session, now);
          }

          const settings = settingsFromTask(session.task);
          const duration =
            session.phaseDurationMs > 0
              ? session.phaseDurationMs
              : phaseDurationMs(session.phase, settings);
          const remaining = Math.max(
            0,
            Math.min(duration, session.remainingMs ?? duration),
          );
          const expiresAt = new Date(now.getTime() + remaining);

          session.status = 'running';
          session.phaseDurationMs = duration;
          session.remainingMs = null;
          session.lastStartTime = now.getTime();
          session.countTimeAfterPause = null;
          session.expiresAt = expiresAt;
          session.isActive = true;
          session.revision = currentRevision + 1;
          session.lastCommandId = dto.commandId ?? null;

          const saved = await this.timerRepo.save(session);
          saved.task = session.task;
          effects.emitTimerUpdated = {
            revision: saved.revision,
            originClientId,
          };
          return buildSnapshot(saved, now);
        }

        case 'finish': {
          if (!session || session.status === 'idle') {
            conflictError = new ConflictException({
              message: 'Timer is idle',
              snapshot: buildSnapshot(session, now),
            });
            return buildSnapshot(session, now);
          }

          const settings = settingsFromTask(session.task);
          const duration =
            session.phaseDurationMs > 0
              ? session.phaseDurationMs
              : phaseDurationMs(session.phase, settings);
          const remaining =
            session.status === 'running' && session.expiresAt
              ? Math.max(0, session.expiresAt.getTime() - now.getTime())
              : (session.remainingMs ?? duration);

          if (session.phase % 2 === 1 && session.taskId && duration > 0) {
            const elapsed = Math.max(0, duration - remaining);
            const fraction = Math.round((elapsed / duration) * 100) / 100;
            if (fraction > 0) {
              await this.taskService.incrementPomodoro(
                userId,
                session.taskId,
                fraction,
              );
              effects.emitTasksChanged = { originClientId };
            }
          }

          const nextPhase = session.phase + 1;
          const nextDuration = phaseDurationMs(nextPhase, settings);

          session.status = 'paused';
          session.phase = nextPhase;
          session.phaseDurationMs = nextDuration;
          session.remainingMs = nextDuration;
          session.countTimeAfterPause = Math.ceil(nextDuration / 1000);
          session.lastStartTime = null;
          session.expiresAt = null;
          session.isActive = false;
          session.revision = currentRevision + 1;
          session.lastCommandId = dto.commandId ?? null;

          const saved = await this.timerRepo.save(session);
          saved.task = session.task;
          effects.emitTimerUpdated = {
            revision: saved.revision,
            originClientId,
          };
          return buildSnapshot(saved, now);
        }

        case 'stop': {
          if (!session || session.status === 'idle') {
            return buildSnapshot(session, now);
          }

          const stoppedTitle = session.task?.title;
          session.status = 'idle';
          session.taskId = null;
          session.task = null;
          session.phase = 0;
          session.phaseDurationMs = 0;
          session.remainingMs = null;
          session.lastStartTime = null;
          session.countTimeAfterPause = null;
          session.expiresAt = null;
          session.isActive = false;
          session.revision = currentRevision + 1;
          session.lastCommandId = dto.commandId ?? null;

          const saved = await this.timerRepo.save(session);
          effects.notificationText = `⏹ Таймер по задаче "${stoppedTitle}" остановлен`;
          effects.emitTimerUpdated = {
            revision: saved.revision,
            originClientId,
          };
          return buildSnapshot(saved, now);
        }
      }
    });

    await this.flushSideEffects(userId, effects);

    if (conflictError) {
      throw conflictError;
    }

    return snapshot;
  }

  /**
   * Завершает все истёкшие активные таймеры, начисляет помодоро,
   * переводит в следующую фазу и рассылает уведомления и SSE.
   */
  async processExpiredTimers(now = new Date()): Promise<void> {
    const candidates = await this.timerRepo.findExpiredRunning(now);
    const userIds = Array.from(new Set(candidates.map((s) => s.userId)));

    for (const userId of userIds) {
      const effects: SideEffects = {};
      await this.timerRepo.exclusive(async () => {
        const session = await this.loadNormalizedSession(userId, effects);
        if (session) {
          await this.settleIfExpired(session, now, effects);
        }
      });
      await this.flushSideEffects(userId, effects);
    }
  }

  private async loadNormalizedSession(
    userId: number,
    effects: SideEffects,
  ): Promise<TimerSession | null> {
    const session = await this.timerRepo.findByUser(userId, [
      'task',
      'task.pomodoroConfig',
    ]);
    if (!session) return null;

    if (session.status !== 'idle' && !session.taskId) {
      session.status = 'idle';
      session.task = null;
      session.phase = 0;
      session.phaseDurationMs = 0;
      session.remainingMs = null;
      session.lastStartTime = null;
      session.countTimeAfterPause = null;
      session.expiresAt = null;
      session.isActive = false;
      session.revision += 1;
      await this.timerRepo.save(session);
      effects.emitTimerUpdated = { revision: session.revision };
      return session;
    }

    if (
      session.status === 'idle' &&
      session.phase > 0 &&
      session.taskId &&
      (session.isActive || session.countTimeAfterPause !== null)
    ) {
      const settings = settingsFromTask(session.task);
      const duration = phaseDurationMs(session.phase, settings);
      session.phaseDurationMs = duration;
      if (session.isActive && session.expiresAt) {
        session.status = 'running';
        session.remainingMs = null;
      } else {
        session.status = 'paused';
        session.remainingMs =
          session.countTimeAfterPause !== null
            ? session.countTimeAfterPause * 1000
            : duration;
        session.expiresAt = null;
        session.isActive = false;
      }
      await this.timerRepo.save(session);
    }

    return session;
  }

  private async settleIfExpired(
    session: TimerSession,
    now: Date,
    effects: SideEffects,
  ): Promise<boolean> {
    if (
      session.status !== 'running' ||
      !session.expiresAt ||
      session.expiresAt.getTime() > now.getTime()
    ) {
      return false;
    }

    const taskTitle = session.task?.title;
    const settings = settingsFromTask(session.task);

    if (session.phase % 2 === 1 && session.taskId) {
      await this.taskService.incrementPomodoro(
        session.userId,
        session.taskId,
        1,
      );
      effects.emitTasksChanged = {};
    }

    const nextPhase = session.phase + 1;
    const nextDuration = phaseDurationMs(nextPhase, settings);

    session.status = 'paused';
    session.phase = nextPhase;
    session.phaseDurationMs = nextDuration;
    session.remainingMs = nextDuration;
    session.countTimeAfterPause = Math.ceil(nextDuration / 1000);
    session.lastStartTime = null;
    session.expiresAt = null;
    session.isActive = false;
    session.revision += 1;

    await this.timerRepo.save(session);

    effects.notificationText = `⏰ Таймер по задаче "${taskTitle}" завершён!`;
    effects.emitTimerUpdated = { revision: session.revision };
    return true;
  }

  private async flushSideEffects(
    userId: number,
    effects: SideEffects,
  ): Promise<void> {
    if (effects.notificationText) {
      await this.notification.send(userId, effects.notificationText);
    }
    if (effects.emitTasksChanged) {
      const data: Record<string, string> = {};
      if (effects.emitTasksChanged.originClientId) {
        data.originClientId = effects.emitTasksChanged.originClientId;
      }
      this.events.emit(userId, TASKS_CHANGED_EVENT, data);
    }
    if (effects.emitTimerUpdated) {
      const data: Record<string, string> = {
        revision: String(effects.emitTimerUpdated.revision),
      };
      if (effects.emitTimerUpdated.originClientId) {
        data.originClientId = effects.emitTimerUpdated.originClientId;
      }
      this.events.emit(userId, TIMER_UPDATED_EVENT, data);
    }
  }
}
