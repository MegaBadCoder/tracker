import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AlfyRestClient } from '../../src/rest-client.js';
import { createServer } from '../../src/server.js';

const project = '00000000-0000-4000-8000-000000000001';
const root = '00000000-0000-4000-8000-000000000002';
const today = '2026-12-14';
const timezone = 'Asia/Yekaterinburg';
const recurrence = { frequency: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] };
const dueDate = '2026-12-13T19:30:00.000Z';
const active = {
  id: 'a',
  title: 'Читать книгу',
  localDay: today,
  dueDate,
  status: 'active',
  projectId: project,
  seriesId: null,
};
const scheduled = {
  ...active,
  id: 's',
  status: 'scheduled',
  localDay: '2026-12-15',
  dueDate: '2026-12-14T19:30:00.000Z',
};
const overdue = {
  ...active,
  id: 'o',
  title: 'Почта',
  status: 'overdue',
  localDay: '2026-12-13',
  dueDate: '2026-12-12T19:30:00.000Z',
};
const missed = { ...overdue, id: root, status: 'missed', seriesId: root };
const completed = { ...active, id: 'c', status: 'completed', seriesId: root };
const backlog = { ...active, id: 'b', status: 'backlog', dueDate: null, localDay: null };
const series = {
  ...scheduled,
  id: 'r',
  seriesId: root,
  recurrence,
  onMissed: 'freeze',
  nextScheduledDay: '2026-12-16',
};
const agenda = { today, timezone, tasks: [active, scheduled, missed, completed, overdue, backlog, series] };

describe('Расписание через MCP', () => {
  let client: Client;
  let server: McpServer;
  const rest = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    rest.get.mockResolvedValue(agenda);
    server = createServer(rest as unknown as AlfyRestClient);
    client = new Client({ name: 'agenda-tests', version: '1.0.0' });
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

  it('публикует схемы инструментов и отправляет одно правило вместо отдельных задач', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'get_today',
        'get_schedule',
        'list_recurring_tasks',
        'get_missed_tasks',
        'find_possible_duplicates',
        'get_day_history',
      ]),
    );
    for (const name of ['create_task', 'update_task']) {
      expect(tools.find((t) => t.name === name)?.inputSchema.properties).toHaveProperty('recurrence');
    }
    rest.post.mockResolvedValue({ id: root });
    rest.patch.mockResolvedValue({});
    const args = { title: 'Читать', dueDate, recurrence, onMissed: 'freeze' };
    await call('create_task', args);
    expect(rest.post).toHaveBeenCalledTimes(1);
    expect(rest.post).toHaveBeenCalledWith('/tasks', { ...args, recurrence: { ...recurrence, interval: 1 } });
    const patch = {
      dueDate,
      recurrence: { frequency: 'daily', interval: 2 },
      rescheduleScope: 'subsequent',
      onMissed: 'shift',
    };
    await call('update_task', { id: root, ...patch });
    expect(rest.patch).toHaveBeenCalledWith('/tasks/' + root, patch);
    await call('update_task', { id: root, recurrence: null });
    expect(rest.patch).toHaveBeenLastCalledWith('/tasks/' + root, { recurrence: null });
  });

  it.each([
    { recurrence },
    { dueDate, recurrence: { ...recurrence, daysOfWeek: [7] } },
    { dueDate, recurrence: { ...recurrence, interval: 0 } },
  ])('отклоняет неверное расписание %j', async (args) => {
    const response = await client.callTool({ name: 'create_task', arguments: { title: 'Читать', ...args } });
    expect(response.isError).toBe(true);
    expect(rest.post).not.toHaveBeenCalled();
  });

  it('требует первую дату для включения повторов у задачи без даты', async () => {
    rest.get.mockResolvedValueOnce(backlog);
    const response = await client.callTool({ name: 'update_task', arguments: { id: root, recurrence } });
    expect(response.isError).toBe(true);
    expect(rest.patch).not.toHaveBeenCalled();
  });

  it('отделяет сегодняшние дела от пропусков, будущих и задач без даты', async () => {
    expect(await call('get_today')).toMatchObject({ today, timezone, active: [{ id: 'a' }], overdue: [{ id: 'o' }] });
    expect(await call('list_tasks', { status: 'pending' })).toEqual([active, overdue]);
    expect(await call('list_tasks', { status: 'open' })).toEqual([active, scheduled, overdue, backlog, series]);
    expect(await call('list_tasks', { due_from: today, due_to: today, status: 'active' })).toEqual([active]);
    expect(await call('get_missed_tasks', { due_to: '2026-12-13' })).toMatchObject({ missed: [{ id: root }] });
    expect(await call('get_missed_tasks', { due_from: today })).toMatchObject({ missed: [] });
    expect(await call('get_today', { project_id: root })).toMatchObject({ active: [], overdue: [] });
  });

  it('показывает одну запись на серию и считает историю по корню', async () => {
    expect(await call('list_recurring_tasks')).toMatchObject({
      series: [
        { seriesId: root, recurrence, nearest: { id: 'r' }, nextScheduledDay: '2026-12-16', completed: 1, missed: 1 },
      ],
    });
  });

  it('различает совпадения по времени и отдельные дни, исключает серии и чужие проекты', async () => {
    rest.get.mockResolvedValue({
      ...agenda,
      tasks: [
        ...agenda.tasks,
        { ...active, id: 'same', title: ' читать   КНИГУ ' },
        { ...active, id: 'other', projectId: null },
        { ...active, id: 'done', status: 'completed' },
      ],
    });
    expect(await call('find_possible_duplicates')).toMatchObject({
      possibleDuplicates: [[{ id: 'a' }, { id: 'same' }]],
      repeatedSchedules: [[{ id: 'a' }, { id: 'same' }, { id: 's' }]],
    });
    expect(rest.del).not.toHaveBeenCalled();
    expect(rest.patch).not.toHaveBeenCalled();
    expect(rest.post).not.toHaveBeenCalled();
  });

  it('фильтрует расписание по проекту и скрывает ID источника виртуального события в истории', async () => {
    rest.get.mockResolvedValueOnce({ events: [{ projectId: project }, { projectId: null }] });
    expect(await call('get_schedule', { due_from: today, due_to: today, project_id: project })).toEqual({
      events: [{ projectId: project }],
    });
    expect(rest.get).toHaveBeenCalledWith('/tasks/schedule', { from: today, to: today });
    rest.get.mockResolvedValueOnce([
      {
        kind: 'plan',
        items: [
          { taskId: root, isVirtual: true },
          { taskId: 'a', isVirtual: false },
        ],
      },
    ]);
    expect(await call('get_day_history', { day: today })).toMatchObject([
      { kind: 'plan', items: [{ taskId: null }, { taskId: 'a' }] },
    ]);
    expect(rest.get).toHaveBeenCalledWith('/tasks/day-snapshots/' + today);
  });
});
