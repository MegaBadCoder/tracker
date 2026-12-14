import { Injectable, Logger } from '@nestjs/common';
import { DaySnapshotRepositoryPort } from './domain/day-snapshot-repository.port';
import { TaskRepositoryPort } from './domain/task-repository.port';
import { buildDayItems } from './domain/day-snapshot';
import { shiftToUserWallClock } from './lib/timezone';

function localMinutes(now: Date, timezone: string) {
  const current = shiftToUserWallClock(now, timezone)
    .toISOString()
    .slice(0, 16);
  const previous = shiftToUserWallClock(
    new Date(now.getTime() - 60_000),
    timezone,
  )
    .toISOString()
    .slice(0, 16);
  return { current, previous };
}

@Injectable()
export class DaySnapshotService {
  private readonly logger = new Logger(DaySnapshotService.name);

  constructor(
    private readonly snapshots: DaySnapshotRepositoryPort,
    private readonly tasks: TaskRepositoryPort,
  ) {}

  async getDay(userId: number, day: string) {
    const snapshots = await this.snapshots.findDay(userId, day);
    return snapshots.map(({ kind, timezone, capturedAt, items }) => ({
      kind,
      timezone,
      capturedAt,
      items,
    }));
  }

  /** Сохраняет план по местному времени и итог предыдущего дня в полночь. */
  async captureDue(now: Date): Promise<void> {
    const clocks = new Map<string, ReturnType<typeof localMinutes>>();
    for (const user of await this.snapshots.schedules()) {
      const timezone = user.timezone || 'UTC';
      try {
        const clock = clocks.get(timezone) ?? localMinutes(now, timezone);
        clocks.set(timezone, clock);
        const day = clock.current.slice(0, 10);
        const previousDay = clock.previous.slice(0, 10);
        if (previousDay < day) {
          await this.capture(user.id, previousDay, timezone, 'result', now);
        }
        const scheduled = day + 'T' + user.daySnapshotTime;
        if (
          clock.current === scheduled ||
          (clock.previous < scheduled && scheduled < clock.current)
        ) {
          await this.capture(user.id, day, timezone, 'plan', now);
        }
      } catch (error) {
        this.logger.error(`Ошибка фиксации дня пользователя ${user.id}`, error);
      }
    }
  }

  private async capture(
    userId: number,
    day: string,
    timezone: string,
    kind: 'plan' | 'result',
    capturedAt: Date,
  ) {
    const existing = await this.snapshots.findDay(userId, day);
    if (existing.some((snapshot) => snapshot.kind === kind)) return;
    if (
      kind === 'result' &&
      !existing.some((snapshot) => snapshot.kind === 'plan')
    )
      return;
    const tasks = await this.tasks.findAllByUser(userId);
    const items = buildDayItems(tasks, day, timezone);
    await this.snapshots.insertOnce({
      userId,
      day,
      kind,
      timezone,
      capturedAt,
      items,
    });
  }
}
