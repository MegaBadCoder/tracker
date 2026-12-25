import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import { DataSource, EntitySubscriberInterface, InsertEvent } from 'typeorm';
import { Project, Task } from '../../shared/entities';
import { Team } from './team.entities';
import { enqueue } from './signals';

export const agentActor = new AsyncLocalStorage<string>();

@Injectable()
export class AvailableTasks implements EntitySubscriberInterface<Task> {
  constructor(db: DataSource) {
    db.subscribers.push(this);
  }
  listenTo() {
    return Task;
  }
  async afterInsert({ entity, manager }: InsertEvent<Task>) {
    if (
      !entity?.projectId ||
      entity.assigneeId ||
      entity.completed ||
      entity.isOverdue
    )
      return;
    const team = await manager.findOneBy(Team, { projectId: entity.projectId });
    if (
      !team ||
      !(await manager.existsBy(Project, {
        id: team.projectId,
        userId: entity.userId,
      }))
    )
      return;
    for (const seat of team.agents) {
      if (
        !seat.executor ||
        seat.paused ||
        !seat.notifyFree ||
        seat.permissions.claim === 'deny' ||
        seat.agentId === agentActor.getStore()
      )
        continue;
      await enqueue(
        manager,
        team.projectId,
        seat.agentId,
        'task.available',
        entity.id,
      );
    }
  }
}
