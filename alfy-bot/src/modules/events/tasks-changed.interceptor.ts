import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { TASKS_CHANGED_EVENT, UserEventsPort } from './domain/user-events.port';

/** Заголовок, которым вкладка веб-клиента помечает свои запросы. */
export const CLIENT_ID_HEADER = 'x-client-id';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface TaskMutationRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  user?: { sub: number };
}

/**
 * Интерсептор контроллеров задач: после успешного изменяющего запроса
 * отправляет пользователю `tasks.changed`.
 *
 * Если запрос пришёл с заголовком `X-Client-Id`, его значение уходит в
 * `data.originClientId`, чтобы вкладка-инициатор могла пропустить своё же событие.
 * Запросы на чтение и завершившиеся ошибкой события не порождают.
 */
@Injectable()
export class TasksChangedInterceptor implements NestInterceptor {
  constructor(private readonly events: UserEventsPort) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<TaskMutationRequest>();
    const userId = req.user?.sub;
    if (READ_METHODS.has(req.method) || userId === undefined) {
      return next.handle();
    }

    return next
      .handle()
      .pipe(
        tap(() => this.events.emit(userId, TASKS_CHANGED_EVENT, originOf(req))),
      );
  }
}

function originOf(req: TaskMutationRequest): Record<string, string> {
  const header = req.headers[CLIENT_ID_HEADER];
  const clientId = Array.isArray(header) ? header[0] : header;
  return clientId ? { originClientId: clientId } : {};
}
