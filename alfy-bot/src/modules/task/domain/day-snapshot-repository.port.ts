import type { DaySnapshot, User } from '../../../shared/entities';

export abstract class DaySnapshotRepositoryPort {
  abstract schedules(): Promise<
    Pick<User, 'id' | 'timezone' | 'daySnapshotTime'>[]
  >;
  abstract findDay(userId: number, day: string): Promise<DaySnapshot[]>;
  abstract insertOnce(snapshot: Omit<DaySnapshot, 'user'>): Promise<void>;
}
