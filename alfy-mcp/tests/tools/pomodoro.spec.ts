import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RestError, type AlfyRestClient } from '../../src/rest-client.js';
import { createServer } from '../../src/server.js';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const config = { pomodoroCount: 2, pomodoroDuration: 30, shortBreak: 4, longBreak: 17, longBreakInterval: 3 };
const task = { id, title: 'Учёба', status: 'active', pomodoroConfig: { ...config, pomodoroCompleted: 1 } };
const idle = { status: 'idle', revision: 0, taskId: null, phase: 0, settings: null, remainingMs: null };
const running = {
  status: 'running',
  revision: 1,
  taskId: id,
  phase: 1,
  settings: { longBreakInterval: 3 },
  serverNow: '2026-12-23T01:00:00.100Z',
  expiresAt: '2026-12-23T01:30:00.000Z',
  remainingMs: null,
};
const paused = { ...running, revision: 2, status: 'paused', expiresAt: null, remainingMs: 42000 };

describe('Помодоро через MCP', () => {
  const rest = { get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() };
  let client: Client;
  let server: McpServer;

  beforeEach(async () => {
    vi.resetAllMocks();
    server = createServer(rest as unknown as AlfyRestClient);
    client = new Client({ name: 'pomodoro-tests', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
  });

  afterEach(async () => {
    await Promise.all([client.close(), server.close()]);
  });

  async function call(name: string, args: Record<string, unknown> = {}) {
    const response = await client.callTool({ name, arguments: args });
    expect(response.isError).not.toBe(true);
    return JSON.parse((response.content as { text: string }[])[0].text);
  }

  async function reject(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(true);
    return JSON.stringify(result.content);
  }

  it('публикует поля и инструменты в tools/list', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'set_task_pomodoro',
        'remove_task_pomodoro',
        'increment_task_pomodoro',
        'get_timer',
        'timer_command',
      ]),
    );
    for (const name of ['create_task', 'update_task']) {
      const fields = tools.find((t) => t.name === name)?.inputSchema.properties;
      for (const key of ['isPomodoroTask', ...Object.keys(config)]) expect(fields).toHaveProperty(key);
    }
  });

  it('создаёт задачу по расписанию с настройками одним запросом', async () => {
    const args = {
      title: task.title,
      dueDate: '2026-12-23T10:00:00+05:00',
      recurrence: { frequency: 'daily', interval: 1 },
      ...config,
    };
    rest.post.mockResolvedValue(task);
    expect(await call('create_task', args)).toEqual(task);
    expect(rest.post).toHaveBeenCalledWith('/tasks', { ...args, isPomodoroTask: true });
    expect(rest.put).not.toHaveBeenCalled();
  });

  it('передаёт включение по умолчанию и оставляет обычное создание без изменений', async () => {
    rest.post.mockResolvedValue(task);
    for (const args of [{ title: 'Работа', isPomodoroTask: true }, { title: 'Чтение' }]) {
      await call('create_task', args);
      expect(rest.post).toHaveBeenLastCalledWith('/tasks', args);
    }
  });

  it.each([
    { pomodoroCount: 0 },
    { pomodoroCount: 11 },
    { pomodoroDuration: 2.5 },
    { shortBreak: 16 },
    { longBreak: 4 },
    { longBreakInterval: 1 },
    { isPomodoroTask: false, pomodoroCount: 3 },
  ])('отвергает некорректный план %j до создания', async (args) => {
    await reject('create_task', { title: task.title, ...args });
    expect(rest.post).not.toHaveBeenCalled();
  });

  it('отклоняет неподдерживаемые поля вместо создания задачи с неверными настройками', async () => {
    await reject('create_task', { title: task.title, pomodoroConfig: config });
    await reject('set_task_pomodoro', { id, pomodoroCompleted: 2 });
    await reject('update_task', { id, pomodoroCount: 2, pomodoroCompleted: 0 });
    expect(rest.post).not.toHaveBeenCalled();
    expect(rest.put).not.toHaveBeenCalled();
    expect(rest.patch).not.toHaveBeenCalled();
  });

  it('меняет только переданные параметры и показывает прогресс в сводке дня', async () => {
    rest.put.mockResolvedValue(task);
    for (const name of ['set_task_pomodoro', 'update_task']) {
      expect(await call(name, { id, pomodoroCount: 2 })).toEqual(task);
      expect(rest.put).toHaveBeenLastCalledWith('/tasks/' + id + '/pomodoro-config', { pomodoroCount: 2 });
    }
    expect(rest.patch).not.toHaveBeenCalled();
    rest.get.mockResolvedValue({ tasks: [task], today: '2026-12-23', timezone: 'UTC' });
    expect((await call('get_today')).active[0].pomodoroConfig).toEqual(task.pomodoroConfig);
  });

  it('исключает частичное изменение и удаление без подтверждения', async () => {
    await reject('update_task', { id, pomodoroCount: 2, title: 'Другое' });
    await reject('update_task', { id, isPomodoroTask: false });
    await reject('remove_task_pomodoro', { id });
    rest.get.mockResolvedValueOnce(paused);
    await reject('remove_task_pomodoro', { id, confirm: true });
    expect(rest.del).not.toHaveBeenCalled();
    expect(rest.patch).not.toHaveBeenCalled();
    expect(rest.put).not.toHaveBeenCalled();
    rest.get.mockResolvedValueOnce(idle);
    rest.del.mockResolvedValue({ id, pomodoroConfig: null });
    expect(await call('remove_task_pomodoro', { id, confirm: true })).toEqual({ id, pomodoroConfig: null });
    expect(rest.del).toHaveBeenCalledWith('/tasks/' + id + '/pomodoro-config');
  });

  it('возвращает автозакрытие и следующую задачу при ручном начислении', async () => {
    const result = { task: { ...task, completed: true }, nextInstance: { id: other } };
    rest.get.mockResolvedValue(task);
    rest.patch.mockResolvedValue(result);
    expect(await call('increment_task_pomodoro', { id, increment: 0.5 })).toEqual(result);
    expect(rest.patch).toHaveBeenCalledWith('/tasks/' + id + '/pomodoro', { increment: 0.5 });
    expect(rest.patch).toHaveBeenCalledTimes(1);
  });

  it('отклоняет неверное начисление и задачи без помодоро', async () => {
    for (const increment of [0, -1, 0.001]) await reject('increment_task_pomodoro', { id, increment });
    rest.get.mockResolvedValue({ id, pomodoroConfig: null });
    await reject('increment_task_pomodoro', { id, increment: 1 });
    expect(rest.patch).not.toHaveBeenCalled();
  });

  it.each([
    [idle, null, null],
    [running, 'focus', 1800],
    [paused, 'focus', 42],
    [{ ...paused, phase: 2 }, 'shortBreak', 42],
    [{ ...paused, phase: 6 }, 'longBreak', 42],
  ] as const)('возвращает тип фазы и остаток с сервера %j', async (snapshot, phaseType, remainingSeconds) => {
    rest.get.mockResolvedValue(snapshot);
    expect(await call('get_timer')).toEqual({ ...snapshot, phaseType, remainingSeconds });
    expect(rest.get).toHaveBeenCalledWith('/tasks/timer');
  });

  it.each([
    ['start', idle],
    ['pause', running],
    ['resume', paused],
    ['finish', running],
    ['stop', paused],
  ] as const)('передаёт защищённую ревизией команду %s', async (type, snapshot) => {
    rest.get.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(task);
    rest.post.mockResolvedValue(paused);
    const args = { type, taskId: id, expectedRevision: snapshot.revision };
    await call('timer_command', args);
    expect(rest.post).toHaveBeenCalledWith('/tasks/timer/command', { ...args, commandId: expect.any(String) });
    expect(rest.post).toHaveBeenCalledTimes(1);
  });

  it('не сбрасывает текущую сессию и не изменяет таймер другой задачи или устаревшую фазу', async () => {
    rest.get.mockResolvedValue(running);
    await reject('timer_command', { type: 'start', taskId: id, expectedRevision: 1 });
    await reject('timer_command', { type: 'pause', taskId: other, expectedRevision: 1 });
    await reject('timer_command', { type: 'finish', taskId: id, expectedRevision: 0 });
    await reject('timer_command', { type: 'pause', taskId: id });
    rest.get.mockResolvedValueOnce(idle).mockResolvedValueOnce({ id, pomodoroConfig: null });
    await reject('timer_command', { type: 'start', taskId: id, expectedRevision: 0 });
    expect(rest.post).not.toHaveBeenCalled();
  });

  it('не повторяет команду при конфликте с другим устройством', async () => {
    rest.get.mockResolvedValue(running);
    rest.post.mockRejectedValue(new RestError(409, 'Timer revision mismatch'));
    expect(await reject('timer_command', { type: 'finish', taskId: id, expectedRevision: 1 })).toContain('409');
    expect(rest.post).toHaveBeenCalledTimes(1);
  });
});
