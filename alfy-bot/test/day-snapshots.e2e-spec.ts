import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Task, User } from '../src/shared/entities';
import { DaySnapshotService } from '../src/modules/task/day-snapshot.service';
import { createTestApp } from './helpers/test-app';

describe('Фиксация дня', () => {
  let app: INestApplication<Server>;
  let auth: string;
  let other: string;
  let userId: number;
  let db: DataSource;
  let snapshots: DaySnapshotService;

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app as INestApplication<Server>;
    await app.listen(0, '127.0.0.1');
    auth = `Bearer ${ctx.token}`;
    userId = ctx.userId;
    db = app.get(DataSource);
    snapshots = app.get(DaySnapshotService);
    await db
      .getRepository(User)
      .update(userId, { timezone: 'Asia/Yekaterinburg' });
    const another = await db
      .getRepository(User)
      .save({ firstName: 'Другой', timezone: 'Asia/Kathmandu' });
    other = 'Bearer ' + app.get(JwtService).sign({ sub: another.id });
  });

  afterAll(async () => {
    await app.close();
  });

  function setTime(time: unknown, owner = auth) {
    return request(app.getHttpServer())
      .patch('/api/auth/day-snapshot-time')
      .set('Authorization', owner)
      .send({ daySnapshotTime: time });
  }

  async function read(day: string, owner = auth): Promise<unknown> {
    const res = await request(app.getHttpServer())
      .get('/api/tasks/day-snapshots/' + day)
      .set('Authorization', owner)
      .expect(200);
    return res.body as unknown;
  }

  it('требует авторизации и отклоняет некорректное время', async () => {
    await request(app.getHttpServer())
      .patch('/api/auth/day-snapshot-time')
      .send({ daySnapshotTime: '09:00' })
      .expect(401);
    for (const time of [
      '9:00',
      '24:00',
      '01:60',
      '',
      0,
      undefined,
      ['12:00'],
    ]) {
      await setTime(time).expect(400);
    }
  });

  it('хранит время в профиле и позволяет выключить фиксацию', async () => {
    await setTime('23:59').expect(200, { daySnapshotTime: '23:59' });
    const res = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', auth)
      .expect(200);
    expect(res.body as unknown).toMatchObject({ daySnapshotTime: '23:59' });
    await setTime(null).expect(200, { daySnapshotTime: null });
    await snapshots.captureDue(new Date('2026-11-10T18:59:00Z'));
    expect(await read('2026-11-10')).toEqual([]);
  });

  it('различает локальные даты и пользователей, защищает план от перезаписи, сохраняет итог', async () => {
    await setTime('00:15').expect(200);
    await setTime('00:15', other).expect(200);
    const repo = db.getRepository(Task);
    const task = await repo.save({
      userId,
      title: 'План',
      dueDate: new Date('2026-12-31T20:00:00Z'),
    });
    await snapshots.captureDue(new Date('2026-12-31T18:30:00Z'));
    expect(await read('2027-01-01', other)).toMatchObject([
      { kind: 'plan', items: [] },
    ]);
    expect(await read('2027-01-01')).toEqual([]);
    await snapshots.captureDue(new Date('2026-12-31T19:15:00Z'));
    await repo.update(task.id, { title: 'Итог', completed: true });
    await setTime('01:00').expect(200);
    await snapshots.captureDue(new Date('2026-12-31T20:00:00Z'));
    expect(await read('2027-01-01')).toMatchObject([
      {
        kind: 'plan',
        items: [{ title: 'План', startMinutes: 60, completed: false }],
      },
    ]);
    await snapshots.captureDue(new Date('2027-01-01T19:00:00Z'));
    expect(await read('2027-01-01')).toMatchObject([
      { kind: 'plan', items: [{ title: 'План' }] },
      { kind: 'result', items: [{ title: 'Итог', completed: true }] },
    ]);
  });

  it('разрешает полночь и не дублирует слепок при повторном запуске', async () => {
    await setTime('00:00').expect(200);
    const now = new Date('2027-01-04T19:00:00Z');
    await Promise.all([snapshots.captureDue(now), snapshots.captureDue(now)]);
    expect(await read('2027-01-05')).toMatchObject([
      { kind: 'plan', items: [] },
    ]);
    expect(await read('2027-01-04')).toEqual([]);
  });

  it('фиксирует пропущенное время при переводе часов вперёд и сохраняет первый слепок при переводе назад', async () => {
    await db.getRepository(User).update(userId, { timezone: 'Europe/Berlin' });
    await setTime('02:30').expect(200);
    await snapshots.captureDue(new Date('2027-03-28T01:00:00Z'));
    expect(await read('2027-03-28')).toMatchObject([
      { kind: 'plan', capturedAt: '2027-03-28T01:00:00.000Z' },
    ]);
    await snapshots.captureDue(new Date('2027-10-31T00:30:00Z'));
    await snapshots.captureDue(new Date('2027-10-31T01:30:00Z'));
    expect(await read('2027-10-31')).toMatchObject([
      { kind: 'plan', capturedAt: '2027-10-31T00:30:00.000Z' },
    ]);
  });
});
