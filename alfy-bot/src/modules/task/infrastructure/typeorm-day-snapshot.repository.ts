import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { DaySnapshot, User } from '../../../shared/entities';
import { DaySnapshotRepositoryPort } from '../domain/day-snapshot-repository.port';

@Injectable()
export class TypeOrmDaySnapshotRepository extends DaySnapshotRepositoryPort {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(DaySnapshot)
    private readonly snapshots: Repository<DaySnapshot>,
  ) {
    super();
  }

  schedules() {
    return this.users.find({
      select: ['id', 'timezone', 'daySnapshotTime'],
      where: { daySnapshotTime: Not(IsNull()) },
    });
  }

  findDay(userId: number, day: string) {
    return this.snapshots.find({
      where: { userId, day },
      order: { kind: 'ASC' },
    });
  }

  async insertOnce(snapshot: Omit<DaySnapshot, 'user'>) {
    await this.snapshots
      .createQueryBuilder()
      .insert()
      .values(snapshot)
      .orIgnore()
      .execute();
  }
}
