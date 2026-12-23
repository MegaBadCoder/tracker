import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/test-app';

describe('Настройки помодоро задачи', () => {
  let app: INestApplication<Server>;
  let auth: string;

  beforeAll(async () => {
    const context = await createTestApp();
    app = context.app as INestApplication<Server>;
    await app.listen(0, '127.0.0.1');
    auth = `Bearer ${context.token}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('при частичном изменении возвращает весь план и сохраняет прогресс', async () => {
    const api = request(app.getHttpServer());
    const settings = {
      pomodoroCount: 3,
      pomodoroDuration: 20,
      shortBreak: 4,
      longBreak: 16,
      longBreakInterval: 2,
    };
    const created = await api
      .post('/api/tasks')
      .set('Authorization', auth)
      .send({ title: 'Фокус', isPomodoroTask: true, ...settings })
      .expect(201);
    const { id } = created.body as { id: string };
    const path = '/api/tasks/' + id;
    await api
      .patch(path + '/pomodoro')
      .set('Authorization', auth)
      .send({ increment: 0.5 })
      .expect(200);
    const updated = await api
      .put(path + '/pomodoro-config')
      .set('Authorization', auth)
      .send({ pomodoroDuration: 30 })
      .expect(200);
    const current = await api.get(path).set('Authorization', auth).expect(200);
    for (const response of [updated, current]) {
      expect(response.body as unknown).toMatchObject({
        pomodoroConfig: {
          ...settings,
          pomodoroDuration: 30,
          pomodoroCompleted: 0.5,
        },
      });
    }
  });
});
