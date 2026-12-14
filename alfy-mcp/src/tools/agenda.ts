import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AlfyRestClient } from '../rest-client.js';
import { byDate, compactTask, possibleDuplicates, summarizeSeries, type Agenda } from '../lib/task-agenda.js';

function toText(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

const project = { project_id: z.string().uuid().optional() };
const day = z.string().date().describe('Местная дата профиля, ГГГГ-ММ-ДД');
export const range = { due_from: day.optional(), due_to: day.optional() };

export async function loadAgenda(
  client: AlfyRestClient,
  filter: {
    project_id?: string;
    due_from?: string;
    due_to?: string;
  },
) {
  const { project_id, due_from, due_to } = filter;
  if (due_from && due_to && due_from > due_to) throw new Error('Начало периода позже окончания');
  const { today, timezone, tasks } = await client.get<Agenda>('/tasks/agenda');
  return {
    today,
    timezone,
    tasks: tasks.filter(
      (task) =>
        (project_id === undefined || task.projectId === project_id) &&
        (!due_from || (task.localDay && task.localDay >= due_from)) &&
        (!due_to || (task.localDay && task.localDay <= due_to)),
    ),
  };
}

export function registerAgendaTools(server: McpServer, client: AlfyRestClient) {
  server.registerTool(
    'get_today',
    {
      description:
        'Дела на сегодня в часовом поясе пользователя. Просроченные выводятся отдельно, без будущих задач, пропусков и бэклога.',
      inputSchema: project,
    },
    async (args) => {
      const { today, timezone, tasks } = await loadAgenda(client, args);
      return toText({
        today,
        timezone,
        active: tasks
          .filter((t) => t.status === 'active')
          .sort(byDate)
          .map(compactTask),
        overdue: tasks
          .filter((t) => t.status === 'overdue')
          .sort(byDate)
          .map(compactTask),
      });
    },
  );

  server.registerTool(
    'get_schedule',
    {
      description:
        'Календарь за период до 366 дней включительно. startMinutes — минуты от местной полуночи, null — весь день. Виртуальные повторы не являются дублями, их нельзя закрывать.',
      inputSchema: { due_from: day, due_to: day, ...project },
    },
    async ({ due_from, due_to, project_id }) => {
      const schedule = await client.get<{ events: { projectId: string | null }[] }>('/tasks/schedule', {
        from: due_from,
        to: due_to,
      });
      return toText({
        ...schedule,
        events: schedule.events.filter((e) => !project_id || e.projectId === project_id),
      });
    },
  );

  server.registerTool(
    'list_recurring_tasks',
    {
      description:
        'Действующие серии по одной строке на серию, ближайшая открытая задача, следующая дата по правилу, число выполнений и зафиксированных пропусков.',
      inputSchema: project,
    },
    async (args) => {
      const { tasks, timezone, today } = await loadAgenda(client, {});
      const series = summarizeSeries(tasks).filter((s) => !args.project_id || s.projectId === args.project_id);
      return toText({ today, timezone, series });
    },
  );

  server.registerTool(
    'get_missed_tasks',
    {
      description:
        'Пропуски, сохранённые при политике freeze. Это история, пропущенные экземпляры не требуют выполнения.',
      inputSchema: { ...project, ...range },
    },
    async (args) => {
      const { tasks, timezone } = await loadAgenda(client, args);
      return toText({
        timezone,
        missed: tasks
          .filter((t) => t.status === 'missed')
          .sort(byDate)
          .map(compactTask),
      });
    },
  );

  server.registerTool(
    'find_possible_duplicates',
    {
      description:
        'Только поиск совпадений названия, проекта и времени. repeatedSchedules — похожие задачи в разные дни. Не удаляй и не объединяй их без подтверждения.',
      inputSchema: { ...project, ...range },
    },
    async (args) => {
      const { tasks, timezone } = await loadAgenda(client, args);
      return toText({ timezone, ...possibleDuplicates(tasks) });
    },
  );

  server.registerTool(
    'get_day_history',
    {
      description: 'Сохранённые слепки плана и итога одного дня. Отсутствующий слепок означает, что данных нет.',
      inputSchema: { day },
    },
    async ({ day }) => {
      const snapshots = await client.get<{ items: { taskId: string; isVirtual: boolean }[] }[]>(
        '/tasks/day-snapshots/' + day,
      );
      return toText(
        snapshots.map((snapshot) => ({
          ...snapshot,
          items: snapshot.items.map((item) => (item.isVirtual ? { ...item, taskId: null } : item)),
        })),
      );
    },
  );
}
