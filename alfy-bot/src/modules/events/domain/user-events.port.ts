import { Observable } from 'rxjs';

/** Имя события: задачи пользователя изменились, клиенту стоит перечитать список. */
export const TASKS_CHANGED_EVENT = 'tasks.changed';

/** Полезная нагрузка события; значения — строки, сериализуются в `data` SSE как JSON. */
export type UserEventData = Record<string, string>;

/** Событие SSE-потока пользователя. */
export interface UserEvent {
  type: string;
  data: UserEventData;
}

export abstract class UserEventsPort {
  abstract emit(userId: number, type: string, data?: UserEventData): void;
  abstract subscribe(userId: number): Observable<UserEvent>;
}
