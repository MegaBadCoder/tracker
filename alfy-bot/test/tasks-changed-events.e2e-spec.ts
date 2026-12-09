import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { firstValueFrom, Observable, timeout } from 'rxjs';
import { filter, take, toArray } from 'rxjs/operators';
import { createTestApp } from './helpers/test-app';
import {
  UserEvent,
  UserEventsPort,
} from '../src/modules/events/domain/user-events.port';

describe('tasks.changed SSE events (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let userId: number;
  let stream: Observable<UserEvent>;

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app;
    token = ctx.token;
    userId = ctx.userId;
  });

  beforeEach(() => {
    stream = app.get(UserEventsPort).subscribe(userId);
  });

  afterAll(async () => {
    await app.close().catch(() => {});
  });

  function nextTasksChanged(): Promise<UserEvent> {
    return firstValueFrom(
      stream.pipe(
        filter((e) => e.type === 'tasks.changed'),
        timeout(2000),
      ),
    );
  }

  it('PATCH /tasks/:id от внешнего клиента порождает tasks.changed без originClientId', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'SSE task' })
      .expect(201);
    const task = created.body as { id: string };

    const received = nextTasksChanged();
    await request(app.getHttpServer())
      .patch(`/api/tasks/${task.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ completed: true })
      .expect(200);

    await expect(received).resolves.toEqual({
      type: 'tasks.changed',
      data: {},
    });
  });

  it('передаёт X-Client-Id вкладки-инициатора в originClientId', async () => {
    const received = nextTasksChanged();
    await request(app.getHttpServer())
      .post('/api/tasks')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Client-Id', 'tab-42')
      .send({ title: 'From web tab' })
      .expect(201);

    await expect(received).resolves.toEqual({
      type: 'tasks.changed',
      data: { originClientId: 'tab-42' },
    });
  });

  it('не шлёт события на чтение и на отклонённый запрос', async () => {
    const collected = firstValueFrom(
      stream.pipe(
        filter((e) => e.type === 'tasks.changed'),
        take(1),
        toArray(),
        timeout({ first: 300, with: () => [[]] }),
      ),
    );

    await request(app.getHttpServer())
      .get('/api/tasks')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/tasks/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'nope' })
      .expect(404);

    await expect(collected).resolves.toEqual([]);
  });
});
