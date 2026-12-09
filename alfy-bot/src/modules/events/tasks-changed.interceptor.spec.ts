import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { TasksChangedInterceptor } from './tasks-changed.interceptor';

function contextFor(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function handler(result: unknown = { ok: true }): CallHandler {
  return { handle: () => of(result) };
}

describe('TasksChangedInterceptor', () => {
  let events: { emit: jest.Mock; subscribe: jest.Mock };
  let interceptor: TasksChangedInterceptor;

  beforeEach(() => {
    events = { emit: jest.fn(), subscribe: jest.fn() };
    interceptor = new TasksChangedInterceptor(events);
  });

  it('после успешного PATCH отправляет tasks.changed с id вкладки-инициатора', async () => {
    const ctx = contextFor({
      method: 'PATCH',
      headers: { 'x-client-id': 'tab-1' },
      user: { sub: 7 },
    });

    await lastValueFrom(interceptor.intercept(ctx, handler()));

    expect(events.emit).toHaveBeenCalledWith(7, 'tasks.changed', {
      originClientId: 'tab-1',
    });
  });

  it('без X-Client-Id отправляет событие с пустыми данными', async () => {
    const ctx = contextFor({ method: 'POST', headers: {}, user: { sub: 7 } });

    await lastValueFrom(interceptor.intercept(ctx, handler()));

    expect(events.emit).toHaveBeenCalledWith(7, 'tasks.changed', {});
  });

  it('отправляет событие и для ответа без тела (DELETE)', async () => {
    const ctx = contextFor({ method: 'DELETE', headers: {}, user: { sub: 7 } });

    await lastValueFrom(interceptor.intercept(ctx, handler(undefined)));

    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it('не отправляет событие на GET', async () => {
    const ctx = contextFor({ method: 'GET', headers: {}, user: { sub: 7 } });

    await lastValueFrom(interceptor.intercept(ctx, handler()));

    expect(events.emit).not.toHaveBeenCalled();
  });

  it('не отправляет событие, если обработчик упал', async () => {
    const ctx = contextFor({ method: 'PATCH', headers: {}, user: { sub: 7 } });
    const failing: CallHandler = {
      handle: () => throwError(() => new Error('400')),
    };

    await expect(
      lastValueFrom(interceptor.intercept(ctx, failing)),
    ).rejects.toThrow('400');
    expect(events.emit).not.toHaveBeenCalled();
  });
});
