export const taskStatuses = ['active', 'scheduled', 'overdue', 'missed', 'backlog', 'completed'] as const;

export interface AgendaTask {
  id: string;
  title: string;
  completed: boolean;
  dueDate: string | null;
  localDay: string | null;
  nextScheduledDay: string | null;
  status: (typeof taskStatuses)[number];
  projectId: string | null;
  sprintId: string | null;
  seriesId: string | null;
  recurrence: Record<string, unknown> | null;
  onMissed: 'shift' | 'freeze';
  recurrenceAnchorDate: string | null;
  pomodoroConfig?: {
    pomodoroCount: number;
    pomodoroDuration: number;
    shortBreak: number;
    longBreak: number;
    longBreakInterval: number;
    pomodoroCompleted: number;
  } | null;
}

export interface Agenda {
  today: string;
  timezone: string;
  tasks: AgendaTask[];
}

export function compactTask({
  id,
  title,
  projectId,
  dueDate,
  localDay,
  status,
  seriesId,
  recurrenceAnchorDate,
  pomodoroConfig,
}: AgendaTask) {
  return {
    id,
    title,
    projectId,
    dueDate,
    localDay,
    status,
    seriesId,
    recurrenceAnchorDate,
    pomodoroConfig: pomodoroConfig ?? undefined,
  };
}

export function byDate(a: AgendaTask, b: AgendaTask) {
  return (a.dueDate ?? '~').localeCompare(b.dueDate ?? '~');
}

export function isOpen(task: AgendaTask) {
  return task.status !== 'completed' && task.status !== 'missed';
}

function groupTasks(tasks: AgendaTask[], key: (task: AgendaTask) => string) {
  const groups = new Map<string, AgendaTask[]>();
  for (const task of tasks) {
    const id = key(task);
    const group = groups.get(id) ?? [];
    group.push(task);
    groups.set(id, group);
  }
  return groups;
}

/** Объединяет реальные экземпляры по идентификатору серии, включая завершённый корень. */
export function summarizeSeries(tasks: AgendaTask[]) {
  const groups = groupTasks(
    tasks.filter((t) => t.seriesId),
    (t) => t.seriesId!,
  );
  return [...groups].flatMap(([seriesId, members]) => {
    const open = members.filter(isOpen).sort(byDate);
    const current = open.find((t) => t.recurrence);
    if (!current) return [];
    return [
      {
        seriesId,
        title: current.title,
        projectId: current.projectId,
        recurrence: current.recurrence,
        onMissed: current.onMissed,
        nearest: compactTask(open[0]),
        nextScheduledDay: current.nextScheduledDay,
        completed: members.filter((t) => t.status === 'completed').length,
        missed: members.filter((t) => t.status === 'missed').length,
      },
    ];
  });
}

/** Ищет совпадения отдельных задач. Похожие записи на разные даты выводит отдельно от совпадающих слотов. */
export function possibleDuplicates(tasks: AgendaTask[]) {
  const candidates = tasks.filter((t) => isOpen(t) && !t.seriesId && t.dueDate);
  const groups = groupTasks(candidates, (t) =>
    JSON.stringify([t.projectId, t.title.trim().replace(/\s+/g, ' ').toLowerCase()]),
  );
  const possibleDuplicates = [];
  const repeatedSchedules = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const slots = groupTasks(group.sort(byDate), (t) => t.dueDate!);
    for (const slot of slots.values()) {
      if (slot.length > 1) possibleDuplicates.push(slot.map(compactTask));
    }
    if (new Set(group.map((t) => t.localDay)).size > 1) {
      repeatedSchedules.push(group.map(compactTask));
    }
  }
  return { possibleDuplicates, repeatedSchedules };
}
