import { Task } from '../../../shared/entities';
import { buildAgenda, buildSchedule } from './task-agenda';

const timezone = 'Asia/Yekaterinburg';
const now = new Date('2026-12-13T19:05:00Z');
const today = '2026-12-14';

function task(id: string, due: string | null, extra: Partial<Task> = {}) {
  return Object.assign(new Task(), {
    id,
    title: 'Английский',
    dueDate: due ? new Date(due) : null,
    completed: false,
    recurringCompletedCount: 0,
    ...extra,
  });
}

describe('Расписание задач для агента', () => {
  it('определяет статус по полуночи пользователя и объединяет пропуск с продолжением', () => {
    const agenda = buildAgenda(
      [
        task('a', '2026-12-13T18:59:00Z'),
        task('b', '2026-12-13T19:00:00Z'),
        task('c', '2026-12-14T19:00:00Z'),
        task('d', null),
        task('e', '2026-12-11T10:00:00Z', { completed: true }),
        task('f', '2026-12-12T10:00:00Z', { isOverdue: true }),
        task('g', '2026-12-14T10:00:00Z', {
          recurringParentId: 'f',
          recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1, 3] },
        }),
      ],
      timezone,
      now,
    );
    expect(agenda.today).toBe(today);
    expect(agenda.tasks).toMatchObject([
      { status: 'overdue', seriesId: null },
      { status: 'active', localDay: today },
      { status: 'scheduled' },
      { status: 'backlog' },
      { status: 'completed' },
      { status: 'missed', seriesId: 'f' },
      { status: 'active', seriesId: 'f', nextScheduledDay: '2026-12-16' },
    ]);
  });

  it('не заполняет прошлое и учитывает лимит выполнений корня до начала диапазона', () => {
    const tasks = [
      task('root', '2026-12-01T02:00:00Z', {
        completed: true,
        recurringCompletedCount: 1,
      }),
      task('live', '2026-12-10T02:00:00Z', {
        recurringParentId: 'root',
        recurrence: { frequency: 'daily', interval: 1, endCount: 4 },
      }),
    ];
    expect(
      buildSchedule(tasks, timezone, now, '2026-12-09', '2026-12-18').events,
    ).toMatchObject([
      { taskId: 'live', day: '2026-12-10', status: 'overdue' },
      { taskId: null, day: today, isVirtual: true, startMinutes: 420 },
      { taskId: null, day: '2026-12-15', isVirtual: true },
    ]);
    expect(
      buildSchedule(tasks, timezone, now, '2026-12-16', '2026-12-18').events,
    ).toEqual([]);
  });

  it('сохраняет дни недели и фазу двухнедельной серии при длинном перерыве', () => {
    const tasks = [
      task('root', '2016-12-26T03:00:00Z', {
        recurrence: { frequency: 'weekly', interval: 2, daysOfWeek: [1, 3, 5] },
      }),
    ];
    const events = buildSchedule(
      tasks,
      timezone,
      now,
      today,
      '2026-12-27',
    ).events;
    expect(events.map((event) => event.day)).toEqual([
      '2026-12-14',
      '2026-12-16',
      '2026-12-18',
    ]);
  });

  it('учитывает перенос и оставляет в расписании единственный реальный экземпляр', () => {
    const tasks = [
      task('root', '2026-12-14T03:00:00Z', {
        recurrence: { frequency: 'daily', interval: 1 },
      }),
      task('moved', '2026-12-16T05:00:00Z', {
        recurringParentId: 'root',
        recurrenceAnchorDate: new Date('2026-12-15T03:00:00Z'),
      }),
    ];
    expect(buildAgenda(tasks, timezone, now).tasks[0].nextScheduledDay).toBe(
      '2026-12-16',
    );
    expect(
      buildSchedule(tasks, timezone, now, today, '2026-12-17').events,
    ).toMatchObject([
      { taskId: 'root', day: today },
      {
        taskId: 'moved',
        day: '2026-12-16',
        recurrenceAnchorDate: '2026-12-15T03:00:00.000Z',
      },
      { taskId: null, day: '2026-12-17', recurrenceAnchorDate: null },
    ]);
  });
});
