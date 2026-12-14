import type { Task } from '../../../shared/entities';
import { shiftToUserWallClock } from '../lib/timezone';
import { buildCalendarDays, projectedDates } from './day-snapshot';

function statusOf(task: Task, day: string | null, today: string) {
  if (task.completed) return 'completed';
  if (task.isOverdue) return 'missed';
  if (!day) return 'backlog';
  if (day < today) return 'overdue';
  return day === today ? 'active' : 'scheduled';
}

/** Обогащает задачи статусом на местную дату профиля и группирует экземпляры по корню серии. */
export function buildAgenda(tasks: Task[], timezone: string, now: Date) {
  const localDay = (date: Date) =>
    shiftToUserWallClock(date, timezone).toISOString().slice(0, 10);
  const today = localDay(now);
  const counts = new Map(tasks.map((t) => [t.id, t.recurringCompletedCount]));
  const moved = new Map<string, string>();
  for (const task of tasks) {
    if (task.recurrenceAnchorDate && task.dueDate) {
      const family = task.recurringParentId ?? task.id;
      moved.set(
        family + ':' + localDay(task.recurrenceAnchorDate),
        localDay(task.dueDate),
      );
    }
  }
  const roots = new Set(tasks.map((t) => t.recurringParentId).filter(Boolean));
  return {
    timezone,
    today,
    tasks: tasks.map((task) => {
      const day = task.dueDate ? localDay(task.dueDate) : null;
      const seriesId =
        task.recurringParentId ??
        (task.recurrence || roots.has(task.id) ? task.id : null);
      const count = counts.get(seriesId ?? task.id) ?? 0;
      let nextScheduledDay: string | null = null;
      for (const next of projectedDates(task, timezone, today, count)) {
        const expected = next.toISOString().slice(0, 10);
        const scheduled = moved.get(seriesId + ':' + expected) ?? expected;
        if (scheduled === day || scheduled < today) continue;
        nextScheduledDay = scheduled;
        break;
      }
      return {
        ...task,
        nextScheduledDay,
        seriesId,
        localDay: day,
        status: statusOf(task, day, today),
      };
    }),
  };
}

/** Возвращает расписание без создания задач. Только сохранённые события получают идентификатор для изменений. */
export function buildSchedule(
  tasks: Task[],
  timezone: string,
  now: Date,
  from: string,
  to: string,
) {
  const today = shiftToUserWallClock(now, timezone).toISOString().slice(0, 10);
  const days = buildCalendarDays(tasks, from, to, timezone, today);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const events = [...days.keys()].sort().flatMap((day) =>
    days.get(day)!.map((item) => ({
      ...item,
      day,
      taskId: item.isVirtual ? null : item.taskId,
      status: item.isVirtual
        ? 'scheduled'
        : statusOf(byId.get(item.taskId)!, day, today),
    })),
  );
  return { timezone, today, events };
}
