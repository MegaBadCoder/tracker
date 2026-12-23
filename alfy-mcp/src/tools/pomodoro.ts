import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AlfyRestClient } from '../rest-client.js';

const id = z.string().uuid().describe('UUID сохранённой задачи');
const timerPath = '/tasks/timer';

const pomodoroFields = {
  pomodoroCount: z.number().int().min(1).max(10).optional().describe('Количество раундов, по умолчанию 4'),
  pomodoroDuration: z.number().int().min(1).max(60).optional().describe('Фокус в минутах, по умолчанию 25'),
  shortBreak: z.number().int().min(1).max(15).optional().describe('Короткий перерыв в минутах, по умолчанию 5'),
  longBreak: z.number().int().min(5).max(30).optional().describe('Длинный перерыв в минутах, по умолчанию 15'),
  longBreakInterval: z
    .number()
    .int()
    .min(2)
    .max(10)
    .optional()
    .describe('Число раундов между длинными перерывами, по умолчанию 4'),
};

export const taskPomodoroFields = {
  isPomodoroTask: z
    .boolean()
    .optional()
    .describe('Включить помодоро. Любая настройка также включает их. Для удаления используй remove_task_pomodoro.'),
  ...pomodoroFields,
};

type TaskSettings = Partial<Record<keyof typeof pomodoroFields, number>> & { isPomodoroTask?: boolean };

/** Возвращает переданные параметры помодоро, пустой объект для стандартного плана или null при отсутствии плана. */
export function extractPomodoroSettings(args: TaskSettings) {
  const config = Object.fromEntries(
    Object.entries(args).filter(([key, value]) => Object.hasOwn(pomodoroFields, key) && value !== undefined),
  );
  if (Object.keys(config).length === 0 && !args.isPomodoroTask) return null;
  if (args.isPomodoroTask === false) throw new Error('Настройки помодоро несовместимы с isPomodoroTask: false');
  return config;
}

interface TimerSnapshot {
  status: 'idle' | 'running' | 'paused';
  revision: number;
  taskId: string | null;
  phase: number;
  serverNow: string;
  expiresAt: string | null;
  remainingMs: number | null;
  settings: { longBreakInterval: number } | null;
}

function toText(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

function phaseType({ phase, settings }: TimerSnapshot) {
  if (!phase || !settings) return null;
  if (phase % 2 === 1) return 'focus';
  return (phase / 2) % settings.longBreakInterval === 0 ? 'longBreak' : 'shortBreak';
}

function timerResult(snapshot: TimerSnapshot) {
  const { status, expiresAt, serverNow, remainingMs } = snapshot;
  const remaining = status === 'running' && expiresAt ? Date.parse(expiresAt) - Date.parse(serverNow) : remainingMs;
  return toText({
    ...snapshot,
    phaseType: phaseType(snapshot),
    remainingSeconds: remaining === null ? null : Math.max(0, Math.ceil(remaining / 1000)),
  });
}

async function requirePomodoroTask(client: AlfyRestClient, taskId: string) {
  const task = await client.get<{ pomodoroConfig: unknown; completed: boolean; isOverdue: boolean }>(
    `/tasks/${taskId}`,
  );
  if (!task.pomodoroConfig) throw new Error('Сначала включите помодоро через set_task_pomodoro');
  if (task.completed || task.isOverdue) throw new Error('Задача уже выполнена или отмечена как пропуск');
}

/** Регистрирует настройку раундов, ручной учёт и команды серверного таймера текущего пользователя. */
export function registerPomodoroTools(server: McpServer, client: AlfyRestClient) {
  server.registerTool(
    'set_task_pomodoro',
    {
      description:
        'Включить помодоро или изменить указанные настройки задачи без сброса прогресса. Только id включает стандартные настройки у обычной задачи. Текущая фаза таймера сохранит свою длительность.',
      inputSchema: z.object({ id, ...pomodoroFields }).strict(),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...config }) => toText(await client.put(`/tasks/${id}/pomodoro-config`, config)),
  );

  server.registerTool(
    'remove_task_pomodoro',
    {
      description:
        'Отключить помодоро у задачи. Настройки и накопленный счётчик будут удалены. Требуется явное подтверждение пользователя.',
      inputSchema: { id, confirm: z.literal(true) },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id }) => {
      const timer = await client.get<TimerSnapshot>(timerPath);
      if (timer.taskId === id) throw new Error('Сначала остановите таймер этой задачи');
      return toText(await client.del(`/tasks/${id}/pomodoro-config`));
    },
  );

  server.registerTool(
    'increment_task_pomodoro',
    {
      description:
        'Вручную добавить выполненные помодоро вне таймера. При достижении цели задача закроется, у серии может появиться nextInstance. Не дублируй начисление таймера и не повторяй запрос без проверки get_task.',
      inputSchema: {
        id,
        increment: z.number().positive().max(10).multipleOf(0.01).describe('Число раундов, например 1 или 0.5'),
      },
      annotations: { idempotentHint: false },
    },
    async ({ id, increment }) => {
      await requirePomodoroTask(client, id);
      return toText(await client.patch(`/tasks/${id}/pomodoro`, { increment }));
    },
  );

  server.registerTool(
    'get_timer',
    {
      description:
        'Текущая сессия помодоро на всех устройствах. Возвращает taskId, статус, тип фазы, остаток в секундах и revision для timer_command. Истёкшая фаза учитывается сервером.',
      inputSchema: {},
    },
    async () => timerResult(await client.get<TimerSnapshot>(timerPath)),
  );

  server.registerTool(
    'timer_command',
    {
      description:
        'Управление помодоро конкретной задачи. start начинает с первой фазы, pause ставит на паузу, resume продолжает, finish завершает фазу с зачётом отработанной доли и ставит следующую на паузу, stop останавливает без зачёта незавершённой фазы. Сначала получи get_timer.',
      inputSchema: {
        taskId: id,
        type: z.enum(['start', 'pause', 'resume', 'finish', 'stop']),
        expectedRevision: z
          .number()
          .int()
          .nonnegative()
          .describe('revision из последнего ответа get_timer или timer_command'),
      },
      annotations: { idempotentHint: false },
    },
    async ({ taskId, type, expectedRevision }) => {
      const timer = await client.get<TimerSnapshot>(timerPath);
      if (timer.revision !== expectedRevision)
        throw new Error('Таймер изменился. Сверьте задачу и фазу через get_timer');
      if (type === 'start') {
        if (timer.status !== 'idle')
          throw new Error('Уже есть сессия. Для продолжения используйте resume, для остановки — stop');
        await requirePomodoroTask(client, taskId);
      } else if (timer.taskId !== taskId) {
        throw new Error('Нет сессии для этой задачи. Проверьте get_timer');
      }
      return timerResult(
        await client.post<TimerSnapshot>(`${timerPath}/command`, {
          type,
          taskId,
          expectedRevision,
          commandId: randomUUID(),
        }),
      );
    },
  );
}
