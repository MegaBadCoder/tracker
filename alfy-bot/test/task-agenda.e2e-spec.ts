import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Task, User } from '../src/shared/entities';
import { OverdueRecurringService } from '../src/modules/task/overdue-recurring.service';
import { createTestApp } from './helpers/test-app';

describe('API расписания задач', () => {
  let app: INestApplication<Server>;
  let auth: string;
  let db: DataSource;

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app as INestApplication<Server>;
    await app.listen(0, '127.0.0.1');
    auth = `Bearer ${ctx.token}`;
    db = app.get(DataSource);
    await db
      .getRepository(User)
      .update(ctx.userId, { timezone: 'Asia/Yekaterinburg' });
    const other = await db.getRepository(User).save({ firstName: 'Другой' });
    await db.getRepository(Task).save({
      userId: other.id,
      title: 'Чужая',
      dueDate: new Date('2099-05-01T19:00:00Z'),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('проверяет авторизацию и границы периода', async () => {
    for (const path of ['agenda', 'schedule']) {
      await request(app.getHttpServer())
        .get('/api/tasks/' + path)
        .expect(401);
    }
    for (const query of [
      {},
      { from: '2026-02-30', to: '2026-03-07' },
      { from: '2026-12-05', to: '2026-12-04' },
      { from: '2026-01-01', to: '2027-01-02' },
    ]) {
      await request(app.getHttpServer())
        .get('/api/tasks/schedule')
        .query(query)
        .set('Authorization', auth)
        .expect(400);
    }
  });

  it('скрывает чужие записи, заменяет прогноз реальной задачей и останавливает серию по лимиту', async () => {
    const api = request(app.getHttpServer());
    const read = async (path: string): Promise<unknown> => {
      const response = await api
        .get('/api/tasks/' + path)
        .set('Authorization', auth)
        .expect(200);
      return response.body as unknown;
    };
    const created = await api
      .post('/api/tasks')
      .set('Authorization', auth)
      .send({
        title: 'Зарядка',
        dueDate: '2099-05-01T19:30:00Z',
        recurrence: { frequency: 'daily', interval: 1, endCount: 2 },
        onMissed: 'freeze',
      })
      .expect(201);
    const { id } = created.body as { id: string };
    const schedule = 'schedule?from=2099-05-01&to=2099-05-07';
    expect(await read(schedule)).toMatchObject({
      timezone: 'Asia/Yekaterinburg',
      events: [
        { taskId: id, day: '2099-05-02', startMinutes: 30, seriesId: id },
        { taskId: null, day: '2099-05-03', isVirtual: true, seriesId: id },
      ],
    });
    expect(await read('agenda')).toMatchObject({
      tasks: [
        {
          id,
          seriesId: id,
          status: 'scheduled',
          nextScheduledDay: '2099-05-03',
          onMissed: 'freeze',
        },
      ],
    });
    const result = await api
      .patch('/api/tasks/' + id)
      .set('Authorization', auth)
      .send({ completed: true })
      .expect(200);
    const { nextInstance } = result.body as { nextInstance: { id: string } };
    expect(await read(schedule)).toMatchObject({
      events: [
        { taskId: id, status: 'completed' },
        {
          taskId: nextInstance.id,
          day: '2099-05-03',
          isVirtual: false,
          seriesId: id,
        },
      ],
    });
    expect(await db.getRepository(Task).count()).toBe(3);
  });

  it('после перерыва сохраняет пропуск и создаёт продолжение на местное сегодня', async () => {
    const user = await db
      .getRepository(User)
      .save({ firstName: 'Тест', timezone: 'Asia/Yekaterinburg' });
    const repo = db.getRepository(Task);
    const missed = await repo.save({
      userId: user.id,
      title: 'Музыка',
      dueDate: new Date('2026-04-21T19:30:00Z'),
      recurrence: { frequency: 'daily', interval: 1 },
      onMissed: 'freeze',
    });
    await app
      .get(OverdueRecurringService)
      .processForUser(
        user.id,
        'Asia/Yekaterinburg',
        new Date('2026-04-28T19:00:00Z'),
      );
    expect(await repo.findBy({ userId: user.id })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: missed.id,
          isOverdue: true,
          recurrence: null,
        }),
        expect.objectContaining({
          recurringParentId: missed.id,
          isOverdue: false,
          dueDate: new Date('2026-04-28T19:30:00Z'),
        }),
      ]),
    );
  });
});
