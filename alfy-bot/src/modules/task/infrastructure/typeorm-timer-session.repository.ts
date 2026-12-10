import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { withSqliteAccess } from '../../../shared/database/serialized-sqlite';
import { TimerSession } from '../../../shared/entities/timer-session.entity';
import { TimerSessionRepositoryPort } from '../domain/timer-session-repository.port';

@Injectable()
export class TypeOrmTimerSessionRepository extends TimerSessionRepositoryPort {
  constructor(
    @InjectRepository(TimerSession)
    private readonly repo: Repository<TimerSession>,
  ) {
    super();
  }

  exclusive<T>(work: () => Promise<T>): Promise<T> {
    return withSqliteAccess(this.repo.manager.connection, work);
  }

  async findByUser(
    userId: number,
    relations?: string[],
  ): Promise<TimerSession | null> {
    return this.repo.findOne({
      where: { userId },
      order: { updatedAt: 'DESC' },
      relations,
    });
  }

  async findExpiredRunning(now: Date): Promise<TimerSession[]> {
    return this.repo.find({
      where: { status: 'running', expiresAt: LessThanOrEqual(now) },
      relations: ['task', 'task.pomodoroConfig'],
    });
  }

  async save(session: TimerSession): Promise<TimerSession> {
    return this.repo.save(session);
  }

  create(data: Partial<TimerSession>): TimerSession {
    return this.repo.create(data);
  }

  async remove(session: TimerSession): Promise<void> {
    await this.repo.remove(session);
  }
}
