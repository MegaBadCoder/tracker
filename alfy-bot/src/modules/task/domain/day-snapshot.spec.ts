import { PomodoroConfig, Task } from '../../../shared/entities';
import { buildDayItems } from './day-snapshot';

describe('Содержимое слепка календаря', () => {
  const day = '2026-12-14';
  const timezone = 'Asia/Yekaterinburg';
  const daily = Object.assign(new Task(), {
    id: 'series',
    title: 'Зарядка',
    dueDate: new Date('2026-12-13T02:00:00Z'),
    recurrence: { frequency: 'daily', interval: 1 },
    recurringCompletedCount: 0,
  });

  it('учитывает виртуальное вхождение и границы дня профиля', () => {
    const allDay = Object.assign(new Task(), {
      id: 'all',
      dueDate: new Date('2026-12-13T19:00:00Z'),
    });
    const nextDay = Object.assign(new Task(), {
      id: 'tomorrow',
      dueDate: new Date('2026-12-14T19:00:00Z'),
    });
    expect(
      buildDayItems([daily, allDay, nextDay], day, timezone),
    ).toMatchObject([
      { taskId: 'all', startMinutes: null, durationMinutes: 0 },
      {
        taskId: 'series',
        startMinutes: 420,
        isVirtual: true,
        completed: false,
      },
    ]);
  });

  it('не дублирует перенесённое вхождение и учитывает перерывы помодоро', () => {
    const moved = Object.assign(new Task(), {
      id: 'instance',
      recurringParentId: daily.id,
      dueDate: new Date('2026-12-14T05:00:00Z'),
      recurrenceAnchorDate: new Date('2026-12-14T02:00:00Z'),
      pomodoroConfig: Object.assign(new PomodoroConfig(), {
        pomodoroDuration: 25,
        pomodoroCount: 5,
        shortBreak: 5,
        longBreak: 15,
        longBreakInterval: 4,
      }),
    });
    expect(buildDayItems([daily, moved], day, timezone)).toMatchObject([
      {
        taskId: 'instance',
        seriesId: 'series',
        isVirtual: false,
        durationMinutes: 155,
        startMinutes: 600,
      },
    ]);
    moved.dueDate = new Date('2026-12-15T05:00:00Z');
    expect(buildDayItems([daily, moved], day, timezone)).toEqual([]);
  });
});
