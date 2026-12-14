import type { Task } from '../../../shared/entities';
import type { DaySnapshotItem } from '../../../shared/entities/day-snapshot.entity';
import { shiftToUserWallClock } from '../lib/timezone';
import {
  computeNextDueDate,
  findNextOccurrenceOnOrAfter,
  seriesDueDate,
} from './recurrence.utils';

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
    missed: !isVirtual && !task.completed && Boolean(task.isOverdue),
    recurrenceAnchorDate: isVirtual
      ? null
      : (task.recurrenceAnchorDate?.toISOString() ?? null),
    seriesId: task.recurringParentId ?? (task.recurrence ? task.id : null),
  };
}

/** Вычисляет местные даты следующих вхождений при выполнении текущего и каждого запланированного повтора. */
export function* projectedDates(
  task: Task,
  timezone: string,
  today: string,
  completed: number,
) {
  const slot = seriesDueDate(task);
  if (!slot || !task.recurrence || task.completed || task.isOverdue) return;
  let count = completed + 1;
  let next = findNextOccurrenceOnOrAfter(
    shiftToUserWallClock(slot, timezone),
    task.recurrence,
    new Date(today),
    count,
  );
  while (next && next.getUTCFullYear() <= 9999) {
    yield next;
    const previous = next;
    next = computeNextDueDate(previous, task.recurrence, ++count);
    if (next && next <= previous) return;
  }
}

/** Возвращает события локального дня YYYY-MM-DD, включая ещё не созданные вхождения серий. */
export function buildDayItems(
  tasks: Task[],
  day: string,
  timezone: string,
): DaySnapshotItem[] {
  return buildCalendarDays(tasks, day, day, timezone, day).get(day) ?? [];
}

/** Возвращает события по местным датам включительно. Виртуальные повторы начинаются с указанной даты. */
export function buildCalendarDays(
  tasks: Task[],
  from: string,
  to: string,
  timezone: string,
  virtualFrom: string,
) {
  const days = new Map<string, DaySnapshotItem[]>();
  const occupied = new Set<string>();
  const sources = new Map<string, Task>();
  const counts = new Map(
    tasks.map((task) => [task.id, task.recurringCompletedCount]),
  );
  const roots = new Set(
    tasks.map((task) => task.recurringParentId).filter(Boolean),
  );
  const dateKey = (date: Date) => date.toISOString().slice(0, 10);
  function add(day: string, item: DaySnapshotItem) {
    const items = days.get(day) ?? [];
    items.push(item);
    days.set(day, items);
  }
  for (const task of tasks) {
    const family = task.recurringParentId ?? task.id;
    if (task.dueDate) {
      const local = shiftToUserWallClock(task.dueDate, timezone);
      const day = dateKey(local);
      occupied.add(family + ':' + day);
      if (day >= from && day <= to) {
        const item = toItem(task, local, false);
        if (roots.has(task.id)) item.seriesId = task.id;
        add(day, item);
      }
    }
    if (task.recurrenceAnchorDate) {
      const anchor = shiftToUserWallClock(task.recurrenceAnchorDate, timezone);
      occupied.add(family + ':' + dateKey(anchor));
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
    if (virtualFrom > to) continue;
    const count = counts.get(family) ?? task.recurringCompletedCount ?? 0;
    const start =
      task.recurrence?.endCount || from < virtualFrom ? virtualFrom : from;
    for (const next of projectedDates(task, timezone, start, count)) {
      const day = dateKey(next);
      if (day > to) break;
      if (day >= from && !occupied.has(family + ':' + day)) {
        add(day, toItem(task, next, true));
      }
    }
  }
  for (const items of days.values()) {
    items.sort((a, b) => (a.startMinutes ?? -1) - (b.startMinutes ?? -1));
  }
  return days;
}
