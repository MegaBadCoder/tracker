import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PomodoroConfig, Task, TimerSession } from '../../shared/entities';
import {
  TASKS_CHANGED_EVENT,
  UserEventsPort,
} from '../events/domain/user-events.port';
import { NotificationPort } from './domain/notification.port';
import { TaskRepositoryPort } from './domain/task-repository.port';
import { TimerSessionRepositoryPort } from './domain/timer-session-repository.port';
import { TaskService } from './task.service';
import {
  TIMER_UPDATED_EVENT,
  TimerSessionService,
} from './timer-session.service';

function makeTask(overrides: Partial<Task> = {}): Task {
  const cfg = new PomodoroConfig();
  cfg.pomodoroDuration = 25;
  cfg.shortBreak = 5;
  cfg.longBreak = 15;
  cfg.longBreakInterval = 4;
  cfg.pomodoroCount = 4;
  cfg.pomodoroCompleted = 0;

  return {
    id: 'task-1',
    userId: 1,
    title: 'Тестовая задача',
    pomodoroConfig: cfg,
    ...overrides,
  } as Task;
}

function makeSession(overrides: Partial<TimerSession> = {}): TimerSession {
  const session = new TimerSession();
  Object.assign(session, {
    id: 'session-1',
    userId: 1,
    taskId: 'task-1',
    status: 'running',
    phase: 1,
    phaseDurationMs: 25 * 60_000,
    remainingMs: null,
    lastStartTime: null,
    countTimeAfterPause: null,
    expiresAt: new Date('2026-12-10T10:25:00.000Z'),
    isActive: true,
    revision: 1,
    lastCommandId: null,
    createdAt: new Date('2026-12-10T10:00:00.000Z'),
    updatedAt: new Date('2026-12-10T10:00:00.000Z'),
    task: makeTask(),
    ...overrides,
  });
  return session;
}

describe('TimerSessionService', () => {
  let service: TimerSessionService;
  let storedSession: TimerSession | null;
  let timerRepo: Record<string, jest.Mock>;
  let taskRepo: Record<string, jest.Mock>;
  let taskService: Record<string, jest.Mock>;
  let notification: Record<string, jest.Mock>;
  let events: Record<string, jest.Mock>;

  beforeEach(async () => {
    storedSession = null;

    timerRepo = {
      exclusive: jest.fn().mockImplementation((work: () => Promise<unknown>) => work()),
      findByUser: jest.fn().mockImplementation(async () => storedSession),
      findExpiredRunning: jest.fn().mockImplementation(async (now: Date) => {
        if (
          storedSession &&
          storedSession.status === 'running' &&
          storedSession.expiresAt &&
          storedSession.expiresAt.getTime() <= now.getTime()
        ) {
          return [storedSession];
        }
        return [];
      }),
      create: jest.fn().mockImplementation((data: Partial<TimerSession>) =>
        makeSession({
          id: 'session-1',
          status: 'idle',
          taskId: null,
          phase: 0,
          phaseDurationMs: 0,
          remainingMs: null,
          expiresAt: null,
          isActive: false,
          revision: 0,
          task: null,
          ...data,
        }),
      ),
      save: jest.fn().mockImplementation(async (session: TimerSession) => {
        storedSession = session;
        return session;
      }),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    taskRepo = {
      findById: jest.fn().mockResolvedValue(makeTask()),
    };

    taskService = {
      incrementPomodoro: jest.fn().mockResolvedValue({ task: makeTask() }),
    };

    notification = {
      send: jest.fn().mockResolvedValue(undefined),
    };

    events = {
      emit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TimerSessionService,
        { provide: TimerSessionRepositoryPort, useValue: timerRepo },
        { provide: TaskRepositoryPort, useValue: taskRepo },
        { provide: TaskService, useValue: taskService },
        { provide: NotificationPort, useValue: notification },
        { provide: UserEventsPort, useValue: events },
      ],
    }).compile();

    service = module.get(TimerSessionService);
  });

  describe('start → pause → resume', () => {
    it('сохраняет оставшиеся 15:00 при паузе и восстанавливает 15:00 при продолжении', async () => {
      const t0 = new Date('2026-12-10T10:00:00.000Z');
      const t10m = new Date('2026-12-10T10:10:00.000Z');
      const t12m = new Date('2026-12-10T10:12:00.000Z');

      const started = await service.executeCommand(
        1,
        { type: 'start', taskId: 'task-1', expectedRevision: 0, commandId: 'c1' },
        'client-a',
        t0,
      );
      expect(started.status).toBe('running');
      expect(started.revision).toBe(1);
      expect(started.expiresAt).toBe('2026-12-10T10:25:00.000Z');
      expect(events.emit).toHaveBeenCalledWith(1, TIMER_UPDATED_EVENT, {
        revision: '1',
        originClientId: 'client-a',
      });

      const paused = await service.executeCommand(
        1,
        { type: 'pause', expectedRevision: 1, commandId: 'c2' },
        'client-a',
        t10m,
      );
      expect(paused.status).toBe('paused');
      expect(paused.revision).toBe(2);
      expect(paused.remainingMs).toBe(15 * 60_000);
      expect(paused.expiresAt).toBeNull();

      const resumed = await service.executeCommand(
        1,
        { type: 'resume', expectedRevision: 2, commandId: 'c3' },
        'client-a',
        t12m,
      );
      expect(resumed.status).toBe('running');
      expect(resumed.revision).toBe(3);
      expect(resumed.remainingMs).toBeNull();
      expect(resumed.expiresAt).toBe('2026-12-10T10:27:00.000Z');

      const snapshotForB = await service.getSnapshot(1, t12m);
      expect(snapshotForB.status).toBe('running');
      expect(
        Date.parse(snapshotForB.expiresAt!) - Date.parse(snapshotForB.serverNow),
      ).toBe(15 * 60_000);
    });
  });

  describe('проверки безопасности, ревизии и идемпотентности', () => {
    it('бросает NotFoundException при start с чужой или несуществующей задачей', async () => {
      taskRepo.findById.mockResolvedValue(null);

      await expect(
        service.executeCommand(1, { type: 'start', taskId: 'foreign-task' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('возвращает 409 Conflict с актуальным snapshot при несовпадении expectedRevision', async () => {
      storedSession = makeSession({ revision: 5 });

      await expect(
        service.executeCommand(
          1,
          {
            type: 'pause',
            expectedRevision: 2,
            commandId: 'stale',
          },
          undefined,
          new Date('2026-12-10T10:10:00.000Z'),
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('идемпотентно возвращает текущий снимок при повторе того же commandId', async () => {
      const t0 = new Date('2026-12-10T10:00:00.000Z');
      const t10m = new Date('2026-12-10T10:10:00.000Z');
      storedSession = makeSession({
        revision: 1,
        phase: 1,
        phaseDurationMs: 25 * 60_000,
        expiresAt: new Date(t0.getTime() + 25 * 60_000),
      });

      const first = await service.executeCommand(
        1,
        { type: 'finish', expectedRevision: 1, commandId: 'cmd-finish-1' },
        'client-a',
        t10m,
      );
      const second = await service.executeCommand(
        1,
        { type: 'finish', expectedRevision: 1, commandId: 'cmd-finish-1' },
        'client-a',
        t10m,
      );

      expect(first.revision).toBe(2);
      expect(second.revision).toBe(2);
      expect(taskService.incrementPomodoro).toHaveBeenCalledTimes(1);
      expect(taskService.incrementPomodoro).toHaveBeenCalledWith(1, 'task-1', 0.4);
    });
  });

  describe('истечение фазы (scheduler и getSnapshot)', () => {
    it('при истечении начисляет 1 помодоро ровно один раз и переводит в следующую фазу', async () => {
      const expiredAt = new Date('2026-12-10T10:25:00.000Z');
      const afterExpiry = new Date('2026-12-10T10:26:00.000Z');
      storedSession = makeSession({
        revision: 1,
        phase: 1,
        status: 'running',
        expiresAt: expiredAt,
      });

      await service.processExpiredTimers(afterExpiry);
      await service.processExpiredTimers(afterExpiry);

      expect(taskService.incrementPomodoro).toHaveBeenCalledTimes(1);
      expect(taskService.incrementPomodoro).toHaveBeenCalledWith(1, 'task-1', 1);
      expect(storedSession!.status).toBe('paused');
      expect(storedSession!.phase).toBe(2);
      expect(storedSession!.remainingMs).toBe(5 * 60_000);
      expect(storedSession!.revision).toBe(2);
      expect(notification.send).toHaveBeenCalledTimes(1);
      expect(events.emit).toHaveBeenCalledWith(1, TASKS_CHANGED_EVENT, {});
      expect(events.emit).toHaveBeenCalledWith(1, TIMER_UPDATED_EVENT, {
        revision: '2',
      });
    });

    it('getSnapshot после дедлайна сам фиксирует истечение, не дожидаясь cron', async () => {
      const afterExpiry = new Date('2026-12-10T10:26:00.000Z');
      storedSession = makeSession({
        revision: 1,
        phase: 1,
        status: 'running',
        expiresAt: new Date('2026-12-10T10:25:00.000Z'),
      });

      const snap = await service.getSnapshot(1, afterExpiry);

      expect(snap.status).toBe('paused');
      expect(snap.phase).toBe(2);
      expect(snap.remainingMs).toBe(5 * 60_000);
      expect(snap.revision).toBe(2);
      expect(taskService.incrementPomodoro).toHaveBeenCalledTimes(1);
    });
  });

  describe('stop', () => {
    it('переводит в idle, сохраняя и инкрементируя revision', async () => {
      storedSession = makeSession({ revision: 4 });

      const stopped = await service.executeCommand(
        1,
        { type: 'stop', expectedRevision: 4, commandId: 'stop-1' },
        'client-a',
        new Date('2026-12-10T10:10:00.000Z'),
      );

      expect(stopped.status).toBe('idle');
      expect(stopped.phase).toBe(0);
      expect(stopped.taskId).toBeNull();
      expect(stopped.revision).toBe(5);
      expect(notification.send).toHaveBeenCalledWith(
        1,
        '⏹ Таймер по задаче "Тестовая задача" остановлен',
      );
      expect(events.emit).toHaveBeenCalledWith(1, TIMER_UPDATED_EVENT, {
        revision: '5',
        originClientId: 'client-a',
      });
    });
  });
});
