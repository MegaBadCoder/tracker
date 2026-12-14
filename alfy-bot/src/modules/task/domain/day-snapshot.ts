import type { Task } from '../../../shared/entities';
import type { DaySnapshotItem } from '../../../shared/entities/day-snapshot.entity';
import { shiftToUserWallClock } from '../lib/timezone';
import { isOccurrenceOnSeries, seriesDueDate } from './recurrence.utils';

function durationMinutes(task: Task): number {
  const config = task.pomodoroConfig;
  if (!config) return task.durationMinutes ?? 60;
  const {
    pomodoroCount,
    pomodoroDuration,
    shortBreak,
    longBreak,
    longBreakInterval,
  } = config;
  const breaks = Math.max(0, pomodoroCount - 1);
  const longBreaks =
    longBreakInterval > 0 ? Math.floor(breaks / longBreakInterval) : 0;
  return (
    pomodoroCount * pomodoroDuration +
    longBreaks * longBreak +
    (breaks - longBreaks) * shortBreak
  );
}

function toItem(task: Task, local: Date, isVirtual: boolean): DaySnapshotItem {
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return {
    taskId: task.id,
    title: task.title,
    projectId: task.projectId,
    startMinutes: minutes || null,
    durationMinutes: minutes ? durationMinutes(task) : 0,
    completed: !isVirtual && task.completed,
    isVirtual,
    seriesId: task.recurringParentId ?? (task.recurrence ? task.id : null),
  };
}

/** Возвращает события локального дня YYYY-MM-DD, включая ещё не созданные вхождения серий. */
export function buildDayItems(
  tasks: Task[],
  day: string,
  timezone: string,
): DaySnapshotItem[] {
  const items: DaySnapshotItem[] = [];
  const occupied = new Set<string>();
  const sources = new Map<string, Task>();
  const start = new Date(day + 'T00:00:00Z');
  const onDay = (date: Date) => date.toISOString().slice(0, 10) === day;

  for (const task of tasks) {
    const family = task.recurringParentId ?? task.id;
    if (task.dueDate) {
      const local = shiftToUserWallClock(task.dueDate, timezone);
      if (onDay(local)) {
        items.push(toItem(task, local, false));
        occupied.add(family);
      }
    }
    if (
      task.recurrenceAnchorDate &&
      onDay(shiftToUserWallClock(task.recurrenceAnchorDate, timezone))
    ) {
      occupied.add(family);
    }
    if (!task.recurrence || task.completed || task.isOverdue) continue;
    const previous = sources.get(family);
    if (
      !previous ||
      !task.recurringParentId ||
      (previous.recurringParentId &&
        task.isAutoCreated &&
        !previous.isAutoCreated)
    ) {
      sources.set(family, task);
    }
  }

  for (const [family, task] of sources) {
    const slot = seriesDueDate(task);
    if (occupied.has(family) || !task.recurrence || !slot) continue;
    const origin = shiftToUserWallClock(slot, timezone);
    if (origin >= start) continue;
    const occurs = isOccurrenceOnSeries(
      origin,
      task.recurrence,
      start,
      task.recurringCompletedCount,
    );
    if (occurs) items.push(toItem(task, origin, true));
  }
  return items.sort((a, b) => (a.startMinutes ?? -1) - (b.startMinutes ?? -1));
}
