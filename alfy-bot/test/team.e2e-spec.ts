import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TestContext } from './helpers/test-app';
import type { Server } from 'node:http';
import { Signal, TaskSummary } from '../src/modules/team/team.entities';
import { User, Task } from '../src/shared/entities';
import { SignalDelivery, WebhookTransport } from '../src/modules/team/signals';

interface AgentProject {
  tasks: TaskSummary[];
  revision: number;
  constitution: { text: string };
  members: { kind: string; ownerId: number; id: string }[];
}
function result(r: request.Response) {
  return r.body as { id: string; token: string; status: string };
}

describe('Команда проекта', () => {
  let ctx: TestContext;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  let owner: string, other: string;
  let project: string, agentId: string, agentToken: string;
  const permissions = {
    create: 'review',
    edit: 'allow',
    claim: 'allow',
    assign: 'deny',
    complete: 'review',
  };
  const settings = {
    executor: true,
    permissions,
    paused: false,
    notifyFree: true,
  };
  const config = {
    name: 'Джон',
    instructions: 'Разбирай задачи',
    webhook: 'https://example.org/hook',
  };
  const deliver = jest.fn().mockResolvedValue(204);
  beforeAll(async () => {
    ctx = await createTestApp();
    const { app } = ctx;
    db = app.get(DataSource);
    await app.listen(0, '127.0.0.1');
    api = request(app.getHttpServer() as Server);
    app.get(WebhookTransport).send = deliver;
    const user = await db.getRepository(User).save({ username: 'test2' });
    owner = 'Bearer ' + ctx.token;
    other = 'Bearer ' + app.get(JwtService).sign({ sub: user.id });
  });
  beforeEach(async () => {
    project = result(
      await api
        .post('/api/projects')
        .set('Authorization', owner)
        .send({ title: 'Команда' })
        .expect(201),
    ).id;
    const a = await api
      .post('/api/teams/agents')
      .set('Authorization', owner)
      .send(config)
      .expect(201);
    agentId = result(a).id;
    agentToken = 'Bearer ' + result(a).token;
  });
  afterAll(() => ctx.app.close());
  function team() {
    return '/api/teams/' + project;
  }
  function agent() {
    return team() + '/agents/' + agentId;
  }
  async function attach() {
    await api.post(agent()).set('Authorization', owner).expect(201);
    await api
      .put(agent())
      .set('Authorization', owner)
      .send(settings)
      .expect(200);
  }
  async function inbox() {
    const response = await api
      .get('/api/agent-work')
      .set('Authorization', agentToken)
      .expect(200);
    return (response.body as { projects: AgentProject[] }).projects[0];
  }
  function submit(
    actions: unknown[],
    revision: number,
    requestId = randomUUID(),
  ) {
    return api
      .post('/api/agent-work/' + project)
      .set('Authorization', agentToken)
      .send({ requestId, revision, actions, reason: 'Проверка' });
  }
  async function task() {
    return result(
      await api
        .post('/api/tasks')
        .set('Authorization', owner)
        .send({ title: 'План', projectId: project })
        .expect(201),
    ).id;
  }
  it('скрывает чужие проекты и личные данные, допускает только участника и снимает назначение при переносе', async () => {
    const id = await task();
    const url = team() + '/tasks/' + id + '/assignee';
    await api
      .put(url)
      .set('Authorization', owner)
      .send({ assigneeId: 'user:' + ctx.userId })
      .expect(400);
    await api.get(team()).set('Authorization', other).expect(403);
    await api.get('/api/tasks').set('Authorization', agentToken).expect(401);
    await api.get('/api/teams').set('Authorization', agentToken).expect(401);
    expect(await inbox()).toBeUndefined();
    await attach();
    const data = await api.get(team()).set('Authorization', owner).expect(200);
    expect(JSON.stringify(data.body)).not.toMatch(
      /tokenHash|signingKey|inviteHash|example.org/,
    );
    await api
      .put(url)
      .set('Authorization', owner)
      .send({ assigneeId: 'user:9999' })
      .expect(400);
    await api
      .put(url)
      .set('Authorization', owner)
      .send({ assigneeId: 'agent:' + agentId })
      .expect(200);
    expect((await inbox()).tasks[0].assigneeId).toBe('agent:' + agentId);
    expect(
      await db.manager.existsBy(Signal, {
        type: 'task.assigned',
        subjectId: id,
      }),
    ).toBe(true);
    await api
      .patch('/api/tasks/' + id)
      .set('Authorization', owner)
      .send({ projectId: null })
      .expect(200);
    expect(
      (await db.manager.findOneByOrFail(Task, { id })).assigneeId,
    ).toBeNull();
  });
  it('разрешает только одну заявку на свободную задачу, защищает согласование и повторный запрос', async () => {
    await attach();
    const id = await task();
    const { revision } = await inbox();
    const key = randomUUID();
    const claim = [{ type: 'claim', taskId: id }];
    const a = await submit(claim, revision, key).expect(201);
    expect(result(a).status).toBe('applied');
    expect(result(await submit(claim, revision, key).expect(201)).id).toBe(
      result(a).id,
    );
    expect(
      result(
        await submit([{ taskId: id, type: 'claim' }], revision, key).expect(
          201,
        ),
      ).id,
    ).toBe(result(a).id);
    await submit([{ type: 'complete', taskId: id }], revision, key).expect(409);
    await submit(claim, revision).expect(409);
    await submit(
      [{ type: 'assign', taskId: id, assigneeId: null }],
      revision,
    ).expect(403);
    const p = await submit(
      [
        { type: 'create', title: 'Бэклог' },
        { type: 'complete', taskId: id },
      ],
      revision,
    ).expect(201);
    expect(result(p).status).toBe('pending');
    await api
      .get('/api/teams/pending/count')
      .set('Authorization', owner)
      .expect(200, { count: 1 });
    await api
      .get('/api/teams/pending/count')
      .set('Authorization', other)
      .expect(200, { count: 0 });
    expect((await inbox()).tasks).toHaveLength(1);
    const url = team() + '/requests/' + result(p).id;
    const choice = { accepted: [0], feedback: 'Оставить задачу открытой' };
    await api.post(url).set('Authorization', other).send(choice).expect(403);
    await api.post(url).set('Authorization', owner).send(choice).expect(201);
    await api.post(url).set('Authorization', owner).send(choice).expect(409);
    expect((await inbox()).tasks).toHaveLength(2);
    expect(
      await db.manager.existsBy(Signal, {
        type: 'approval.decided',
        subjectId: result(p).id,
      }),
    ).toBe(true);
  });
  it('отклоняет устаревший план целиком и перечитывает конституцию', async () => {
    await attach();
    const id = await task();
    const { revision } = await inbox();
    await submit([{ type: 'claim', taskId: id }], revision).expect(201);
    const p = await submit(
      [
        { type: 'create', title: 'Дубль' },
        { type: 'complete', taskId: id },
      ],
      revision,
    ).expect(201);
    await api
      .patch('/api/tasks/' + id)
      .set('Authorization', owner)
      .send({ title: 'Новый план' })
      .expect(200);
    const res = await api
      .post(team() + '/requests/' + result(p).id)
      .set('Authorization', owner)
      .send({ accepted: [0, 1], feedback: '' })
      .expect(201);
    expect(result(res).status).toBe('stale');
    expect((await inbox()).tasks).toHaveLength(1);
    await api
      .put(team() + '/constitution')
      .set('Authorization', owner)
      .send({ revision, text: 'Правила' })
      .expect(200);
    await submit([{ type: 'complete', taskId: id }], revision).expect(409);
    expect((await inbox()).constitution.text).toBe('Правила');
  });
  it('подключает сотрудника по одноразовому коду и отключает его агента вместе с ним', async () => {
    const response = await api
      .post(team() + '/invite')
      .set('Authorization', owner)
      .expect(201);
    await api
      .post('/api/teams/join')
      .set('Authorization', other)
      .send(response.body as { code: string })
      .expect(201);
    await api
      .post('/api/teams/join')
      .set('Authorization', other)
      .send(response.body as { code: string })
      .expect(404);
    const a = await api
      .post('/api/teams/agents')
      .set('Authorization', other)
      .send(config)
      .expect(201);
    agentToken = 'Bearer ' + result(a).token;
    agentId = result(a).id;
    await api.post(agent()).set('Authorization', other).expect(201);
    expect(await inbox()).toBeUndefined();
    await api
      .put(agent())
      .set('Authorization', other)
      .send(settings)
      .expect(403);
    await api
      .put(agent())
      .set('Authorization', owner)
      .send(settings)
      .expect(200);
    const info = await inbox();
    const member = info.members.find(
      (x: { kind: string; ownerId: number }) =>
        x.kind === 'user' && x.ownerId !== ctx.userId,
    );
    const shared = await task();
    const url = team() + '/tasks/' + shared;
    await api
      .post(url + '/complete')
      .set('Authorization', other)
      .expect(403);
    await api
      .put(url + '/assignee')
      .set('Authorization', other)
      .send({ assigneeId: member!.id })
      .expect(200);
    await api
      .post(url + '/complete')
      .set('Authorization', other)
      .expect(201);
    await api
      .delete(team() + '/members/' + member!.id)
      .set('Authorization', owner)
      .expect(200);
    expect(await inbox()).toBeUndefined();
    await api.get(team()).set('Authorization', other).expect(403);
  });
  it('не считает наблюдателя исполнителем и не принимает пустой набор прав', async () => {
    await attach();
    const id = await task();
    await api
      .put(agent())
      .set('Authorization', owner)
      .send({ ...settings, permissions: [] })
      .expect(400);
    await api
      .put(agent())
      .set('Authorization', owner)
      .send({ ...settings, executor: false })
      .expect(200);
    const info = await inbox();
    expect(info.members).toHaveLength(1);
    await submit([{ type: 'claim', taskId: id }], info.revision).expect(403);
    await api
      .put(team() + '/tasks/' + id + '/assignee')
      .set('Authorization', owner)
      .send({ assigneeId: 'user:' + ctx.userId })
      .expect(400);
  });
  it('не применяет разрешённое изменение в пакете с запрещённым и отклоняет повторное согласование', async () => {
    await attach();
    const id = await task();
    const { revision } = await inbox();
    await submit(
      [
        { type: 'claim', taskId: id },
        { type: 'assign', taskId: id, assigneeId: null },
      ],
      revision,
    ).expect(403);
    expect((await inbox()).tasks[0].assigneeId).toBeNull();
    const request = await submit(
      [{ type: 'create', title: 'Новое' }],
      revision,
    ).expect(201);
    const url = team() + '/requests/' + result(request).id;
    const decision = { accepted: [], feedback: 'Есть дубль' };
    await api.post(url).set('Authorization', owner).send(decision).expect(201);
    await api
      .post(url)
      .set('Authorization', owner)
      .send({ accepted: [0], feedback: '' })
      .expect(409);
    expect((await inbox()).tasks).toHaveLength(1);
  });
  it('после смены исполнителя не отправляет старый сигнал и не будит автора новой задачи', async () => {
    await attach();
    const id = await task();
    const url = team() + '/tasks/' + id + '/assignee';
    await api
      .put(url)
      .set('Authorization', owner)
      .send({ assigneeId: 'agent:' + agentId })
      .expect(200);
    await api
      .put(url)
      .set('Authorization', owner)
      .send({ assigneeId: 'user:' + ctx.userId })
      .expect(200);
    await api
      .put(agent())
      .set('Authorization', owner)
      .send({ ...settings, permissions: { ...permissions, create: 'allow' } })
      .expect(200);
    await submit(
      [{ type: 'create', title: 'Предложение' }],
      (await inbox()).revision,
    ).expect(201);
    expect(
      await db.manager.countBy(Signal, { agentId, type: 'task.available' }),
    ).toBe(1);
    const worker = ctx.app.get(SignalDelivery);
    for (let i = 0; i < 5; i++) await worker.tick();
    expect(
      await db.manager.existsBy(Signal, {
        agentId,
        subjectId: id,
        type: 'task.assigned',
        status: 'cancelled',
      }),
    ).toBe(true);
  });
  it('повторяет доставку из БД, отменяет при паузе и отзывает старый ключ', async () => {
    await attach();
    const worker = ctx.app.get(SignalDelivery);
    await worker.tick();
    const id = await task();
    deliver.mockImplementation((_agent: unknown, signal: Signal) =>
      Promise.resolve(signal.subjectId === id ? 503 : 204),
    );
    await worker.tick();
    const row = await db.manager.findOneByOrFail(Signal, {
      type: 'task.available',
      subjectId: id,
    });
    expect(row.status).toEqual('pending');
    deliver.mockResolvedValue(204);
    await db.manager.update(Signal, row.id, { nextAttempt: 0 });
    await worker.tick();
    expect(
      (await db.manager.findOneByOrFail(Signal, { id: row.id })).status,
    ).toBe('sent');
    await api
      .post(agent() + '/wake')
      .set('Authorization', owner)
      .expect(201);
    await api
      .patch('/api/teams/agents/' + agentId)
      .set('Authorization', owner)
      .send({ paused: true })
      .expect(200);
    expect(
      await db.manager.existsBy(Signal, { agentId, status: 'pending' }),
    ).toBe(false);
    await api
      .get('/api/agent-work')
      .set('Authorization', agentToken)
      .expect(401);
    await api
      .post('/api/teams/agents/' + agentId + '/rotate')
      .set('Authorization', owner)
      .expect(201);
    await api
      .patch('/api/teams/agents/' + agentId)
      .set('Authorization', owner)
      .send({ paused: false })
      .expect(200);
    await api
      .get('/api/agent-work')
      .set('Authorization', agentToken)
      .expect(401);
  });
});
