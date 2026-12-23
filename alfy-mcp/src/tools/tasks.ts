import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AlfyRestClient } from '../rest-client.js';
import { isOpen, taskStatuses } from '../lib/task-agenda.js';
import { loadAgenda, range, registerAgendaTools } from './agenda.js';
import { extractPomodoroSettings, registerPomodoroTools, taskPomodoroFields } from './pomodoro.js';
import { RestError } from '../rest-client.js';

function toText(data: unknown): { content: [{ type: 'text'; text: string }] } {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

const recurrence = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).default(1),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional().describe('Дни недели от 0 (воскресенье) до 6 (суббота)'),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  endCount: z.number().int().min(1).optional(),
  endDate: z.string().date().or(z.string().datetime({ offset: true })).optional(),
}).strict();

const onMissed = z.enum(['shift', 'freeze']).optional().describe('shift — сдвинуть, freeze — сохранить пропуск в истории');

export function registerTaskTools(server: McpServer, client: AlfyRestClient): void {
  registerAgendaTools(server, client);
  registerPomodoroTools(server, client);
  server.registerTool(
    'list_tasks',
    {
      description: 'Все записи с местной датой и статусом. Для планирования дня используй get_today. Повторения в разные дни не являются дублями.',
      inputSchema: {
        project_id: z.string().optional().describe('Filter by project UUID'),
        sprint_id: z.string().uuid().nullable().optional().describe('UUID спринта; null — задачи бэклога'),
        status: z.enum([...taskStatuses, 'pending', 'open']).optional().describe('pending — сегодня и просроченные, open — также будущие и без даты. missed — пропуски, backlog — без даты.'),
        ...range,
      },
    },
    async ({ sprint_id, status, ...filter }) => {
      const { tasks } = await loadAgenda(client, filter);
      return toText(tasks.filter(task => {
        if (sprint_id !== undefined && (task.sprintId ?? null) !== sprint_id) return false;
        if (status === 'pending') return task.status === 'active' || task.status === 'overdue';
        if (status === 'open') return isOpen(task);
        return status === undefined || task.status === status;
      }));
    },
  );

  server.registerTool(
    'get_task',
    {
      description: 'Получить задачу по ID со статусом, серией и pomodoroConfig, включая счётчик pomodoroCompleted',
      inputSchema: {
        id: z.string().uuid().describe('Task UUID'),
      },
    },
    async ({ id }) => {
      const { tasks } = await loadAgenda(client, {});
      const task = tasks.find((t) => t.id === id);
      if (task === undefined) {
        throw new RestError(404, `Task with id ${id} not found`);
      }
      return toText(task);
    },
  );

  server.registerTool(
    'create_task',
    {
      description: 'Создать задачу. Для помодоро передай pomodoroCount или isPomodoroTask: true. Для регулярного расписания создай одну задачу с recurrence и dueDate первого вхождения. Не создавай отдельные задачи на каждый день.',
      inputSchema: z.object({
        ...taskPomodoroFields,
        recurrence: recurrence.optional(),
        onMissed,
        title: z.string().min(1).describe('Task title'),
        description: z.string().optional().describe('Task description'),
        priority: z.enum(['high', 'medium', 'low']).optional().describe('Task priority'),
        dueDate: z.string().optional().describe('Due date (ISO 8601)'),
        deadline: z.string().optional().describe('Hard deadline (ISO 8601)'),
        durationMinutes: z.number().int().min(1).optional().describe('Estimated duration in minutes'),
        location: z.string().optional().describe('Location'),
        tags: z.array(z.string()).optional().describe('Tags'),
        projectId: z.string().uuid().optional().describe('Project UUID'),
        columnId: z.string().uuid().optional().describe('Board column UUID'),
        groupId: z.string().uuid().nullable().optional().describe('UUID эпика или истории; null — без группы'),
        sprintId: z.string().uuid().nullable().optional().describe('UUID спринта; null — бэклог; без поля наследуется спринт истории'),
      }).strict(),
    },
    async (args) => {
      if (args.recurrence && !args.dueDate) throw new Error('Для серии укажите dueDate первого вхождения');
      const body = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
      if (extractPomodoroSettings(args)) body.isPomodoroTask = true;
      const created = await client.post('/tasks', body);
      return toText(created);
    },
  );

  server.registerTool(
    'update_task',
    {
      description: 'Изменить задачу или расписание. Настройки помодоро меняй отдельно через set_task_pomodoro или отдельным вызовом update_task. Передай полное правило recurrence или null для отключения повторов.',
      inputSchema: z.object({
        ...taskPomodoroFields,
        recurrence: recurrence.nullable().optional(),
        onMissed,
        rescheduleScope: z.enum(['this', 'subsequent']).optional().describe('Перенести только это вхождение или также последующие'),
        id: z.string().uuid().describe('Task UUID'),
        title: z.string().optional().describe('New title'),
        description: z.string().optional().describe('New description'),
        priority: z.enum(['high', 'medium', 'low']).optional().describe('New priority'),
        dueDate: z.string().optional().describe('New due date (ISO 8601)'),
        deadline: z.string().optional().describe('New deadline (ISO 8601)'),
        durationMinutes: z.number().int().min(1).optional().describe('New duration in minutes'),
        location: z.string().optional().describe('New location'),
        tags: z.array(z.string()).optional().describe('New tags'),
        projectId: z.string().uuid().nullable().optional().describe('Move to project UUID, or null for Inbox'),
        columnId: z.string().uuid().nullable().optional().describe('Move to board column UUID, or null to unset'),
        groupId: z.string().uuid().nullable().optional().describe('UUID эпика или истории; null снимает группу'),
        sprintId: z.string().uuid().nullable().optional().describe('UUID незакрытого спринта; null переносит задачу в бэклог'),
      }).strict(),
    },
    async ({ id, ...rest }) => {
      const config = extractPomodoroSettings(rest);
      if (rest.isPomodoroTask === false) throw new Error('Для отключения с удалением прогресса используйте remove_task_pomodoro');
      if (config) {
        if (Object.keys(rest).some(key => !Object.hasOwn(taskPomodoroFields, key))) {
          throw new Error('Передайте настройки отдельно через set_task_pomodoro. Изменения не применены');
        }
        return toText(await client.put(`/tasks/${id}/pomodoro-config`, config));
      }
      if (rest.recurrence && !rest.dueDate) {
        const task = await client.get<{ dueDate: string | null }>(`/tasks/${id}`);
        if (!task.dueDate) throw new Error('Для серии укажите dueDate первого вхождения');
      }
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined) body[k] = v;
      }
      if (rest.projectId === null && rest.columnId === undefined) {
        body['columnId'] = null;
      }
      if (!Object.keys(body).length) throw new Error('Укажите поля для изменения задачи');
      const updated = await client.patch(`/tasks/${id}`, body);
      return toText(updated);
    },
  );

  server.registerTool(
    'complete_task',
    {
      description: 'Закрыть конкретную задачу. nextInstance — следующий экземпляр серии, его не нужно закрывать вместе с текущим.',
      inputSchema: {
        id: z.string().uuid().describe('Task UUID'),
      },
    },
    async ({ id }) => {
      const updated = await client.patch(`/tasks/${id}`, { completed: true });
      return toText(updated);
    },
  );

  server.registerTool(
    'delete_task',
    {
      description: 'Delete a task. Throws 404 if task does not exist.',
      inputSchema: {
        id: z.string().uuid().describe('Task UUID'),
      },
    },
    async ({ id }) => {
      await client.del(`/tasks/${id}`);
      return toText({ ok: true });
    },
  );
}
