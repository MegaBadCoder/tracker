import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { Project, Task, User } from '../../shared/entities';
import { Agent, Team, TaskSummary } from './team.entities';
import { enqueue } from './signals';

export async function roster(
  m: EntityManager,
  projectId: string,
  userId: number,
  ownerOnly = false,
) {
  const project = await m.findOneBy(Project, { id: projectId });
  if (!project) throw new NotFoundException('Проект не найден');
  const team =
    (await m.findOneBy(Team, { projectId })) ??
    m.create(Team, {
      projectId,
      users: [],
      agents: [],
      constitutions: [],
      revision: 1,
      inviteHash: '',
      inviteExpiry: 0,
    });
  const isOwner = project.userId === userId;
  if (!isOwner && (ownerOnly || !team.users.includes(userId)))
    throw new ForbiddenException('Нет доступа к проекту');
  const users = await m.findBy(User, {
    id: In([project.userId, ...team.users]),
  });
  const agents = await m.findBy(Agent, {
    id: In(team.agents.map((s) => s.agentId)),
  });
  const people = users.map((u) => ({
    id: 'user:' + u.id,
    name:
      [u.firstName, u.lastName].filter(Boolean).join(' ') ||
      u.username ||
      'Участник ' + u.id,
    ownerId: u.id,
    kind: 'user',
    active: true,
    executor: true,
  }));
  const bots = team.agents.flatMap((s) => {
    const agent = agents.find(
      (a) => a.id === s.agentId && a.ownerId === s.ownerId,
    );
    if (!agent || !people.some((p) => p.ownerId === s.ownerId)) return [];
    return [
      {
        id: 'agent:' + s.agentId,
        name: agent.name,
        ownerId: s.ownerId,
        kind: 'agent',
        executor: s.executor,
        active: !s.paused && !agent.paused,
      },
    ];
  });
  const members = [...people, ...bots];
  return {
    team,
    project,
    isOwner,
    members,
    agents,
    eligible: members.filter((p) => p.active && p.executor),
  };
}
export type Roster = Awaited<ReturnType<typeof roster>>;

export function summary(t: Task): TaskSummary {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    priority: t.priority,
    completed: t.completed,
    assigneeId: t.assigneeId ?? null,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function checkAssignment(r: Roster, id: string | null) {
  if (
    id !== null &&
    (r.eligible.length < 2 || !r.eligible.some((x) => x.id === id))
  )
    throw new BadRequestException(
      'Нужен доступный исполнитель из команды проекта',
    );
}

export async function projectTask(m: EntityManager, r: Roster, id: string) {
  const task = await m.findOneBy(Task, {
    projectId: r.project.id,
    id,
    userId: r.project.userId,
    completed: false,
    isOverdue: false,
  });
  if (!task) throw new NotFoundException('Открытая задача проекта не найдена');
  return task;
}

export async function assign(
  m: EntityManager,
  r: Roster,
  task: Task,
  id: string | null,
  actor?: string,
) {
  checkAssignment(r, id);
  if ((task.assigneeId ?? null) === id) return task;
  task.assigneeId = id;
  await m.save(task);
  if (id?.startsWith('agent:') && id !== 'agent:' + actor)
    await enqueue(m, r.project.id, id.slice(6), 'task.assigned', task.id);
  return task;
}
