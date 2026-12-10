import { TimerSession } from '../../../shared/entities/timer-session.entity';

/** Порт репозитория серверных сессий помодоро-таймера. */
export abstract class TimerSessionRepositoryPort {
  abstract exclusive<T>(work: () => Promise<T>): Promise<T>;
  abstract findByUser(
    userId: number,
    relations?: string[],
  ): Promise<TimerSession | null>;
  abstract findExpiredRunning(now: Date): Promise<TimerSession[]>;
  abstract save(session: TimerSession): Promise<TimerSession>;
  abstract create(data: Partial<TimerSession>): TimerSession;
  abstract remove(session: TimerSession): Promise<void>;
}
