import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import { Task } from '../../shared/entities';
import { TaskService } from '../task/task.service';
import {
  UserEventsPort,
  TASKS_CHANGED_EVENT,
} from '../events/domain/user-events.port';
import {
  Action,
  Agent,
  Proposal,
  Seat,
  Team,
  TaskSummary,
} from './team.entities';
import { ReviewDto, SubmitDto } from './team.dto';
import {
  assign,
  checkAssignment,
  projectTask,
  roster,
  Roster,
  summary,
} from './roster';
import { TeamService } from './team.service';
import { enqueue } from './signals';
import { agentActor } from './available';

function activeSeat(r: Roster, agent: Agent) {
  const seat = r.team.agents.find(
    (s) => s.agentId === agent.id && s.ownerId === agent.ownerId && !s.paused,
  );
  if (
    !seat ||
    agent.paused ||
    !r.members.some((p) => p.active && p.id === 'agent:' + agent.id)
  )
    throw new ForbiddenException('Агенту недоступен проект');
  return seat;
}

function validate(action: Action, seat: Seat, r: Roster, task?: Task) {
  const { type, title, description, priority, assigneeId } = action;
  if (!['allow', 'review'].includes(seat.permissions[type]))
    throw new ForbiddenException('Действие запрещено правилами проекта');
  if (
    !seat.executor &&
    (type === 'claim' || type === 'edit' || type === 'complete')
  )
    throw new ForbiddenException('Агент не является исполнителем');
  const edited =
    title !== undefined || description !== undefined || priority !== undefined;
  if (
    (type === 'assign') !== (assigneeId !== undefined) ||
    (type === 'create' || type === 'edit') !== edited
  )
    throw new BadRequestException('Проверьте поля действия');
  if (type === 'create') {
    if (!title || task)
      throw new BadRequestException('Для новой задачи нужно название');
    return;
  }
  if (!task) throw new BadRequestException('Нужен идентификатор задачи');
  const actor = 'agent:' + seat.agentId;
  if (type === 'claim') {
    if (task.assigneeId)
      throw new ConflictException('У задачи уже есть исполнитель');
    checkAssignment(r, actor);
  } else if (type === 'assign') {
    if (assigneeId === actor)
      throw new ForbiddenException('Чтобы взять задачу, используйте claim');
    checkAssignment(r, assigneeId!);
  } else if (task.assigneeId !== actor)
    throw new ForbiddenException('Изменять можно только свои задачи');
}

@Injectable()
export class WorkService {
  constructor(
    private db: DataSource,
    private teams: TeamService,
    private tasks: TaskService,
    private events: UserEventsPort,
  ) {}

  async inbox(auth: string, projectId?: string) {
    return this.db.transaction(async (m) => {
      const agent = await this.teams.authenticate(m, auth);
      const teams = await m.find(Team, {
        where: projectId ? { projectId } : {},
        select: { projectId: true, agents: true },
      });
      const projects: Record<string, unknown>[] = [];
      for (const t of teams) {
        if (
          !t.agents.some((s) => s.agentId === agent.id && !s.paused) ||
          (projectId && projectId !== t.projectId)
        )
          continue;
        const r = await roster(m, t.projectId, agent.ownerId);
        const seat = activeSeat(r, agent);
        const pending = await m.findBy(Proposal, {
          projectId: t.projectId,
          agentId: agent.id,
          status: 'pending',
        });
        const history = await m.find(Proposal, {
          where: { projectId: t.projectId, agentId: agent.id },
          order: { updatedAt: 'DESC' },
          take: 40,
        });
        const tasks = await m.find(Task, {
          where: {
            projectId: t.projectId,
            userId: r.project.userId,
            completed: false,
            isOverdue: false,
          },
          order: { createdAt: 'DESC' },
        });
        projects.push({
          projectId: t.projectId,
          title: r.project.title,
          permissions: seat.permissions,
          executor: seat.executor,
          revision: r.team.revision,
          constitution: r.team.constitutions[0] ?? null,
          members: r.eligible,
          requests: [
            ...pending,
            ...history.filter((p) => p.status !== 'pending'),
          ],
          tasks: tasks.map(summary),
        });
      }
      if (projectId && !projects.length) throw new NotFoundException();
      return {
        agent: {
          id: agent.id,
          name: agent.name,
          instructions: agent.instructions,
          assigneeId: 'agent:' + agent.id,
        },
        projects,
      };
    });
  }

  async submit(auth: string, projectId: string, dto: SubmitDto) {
    const res = await this.db.transaction(async (m) => {
      const agent = await this.teams.authenticate(m, auth);
      const r = await roster(m, projectId, agent.ownerId);
      const seat = activeSeat(r, agent);
      const previous = await m.findOneBy(Proposal, {
        agentId: agent.id,
        requestId: dto.requestId,
      });
      if (previous) {
        if (
          previous.projectId !== projectId ||
          previous.reason !== dto.reason ||
          previous.revision !== dto.revision ||
          !isDeepStrictEqual(
            previous.actions,
            dto.actions.map((a) =>
              Object.fromEntries(
                Object.entries(a).filter(([, value]) => value !== undefined),
              ),
            ),
          )
        )
          throw new ConflictException('Идентификатор уже использован');
        return { request: previous, notify: 0 };
      }
      if (dto.revision !== r.team.revision)
        throw new ConflictException('Обновите контекст проекта');
      const recent = await m.find(Proposal, {
        where: {
          agentId: agent.id,
          createdAt: MoreThan(new Date(Date.now() - 60000)),
        },
        select: { actions: true },
      });
      if (
        recent.reduce((n, p) => n + p.actions.length, 0) + dto.actions.length >
        30
      )
        throw new BadRequestException('Превышен лимит действий агента');
      const before: Record<string, TaskSummary> = {};
      for (const action of dto.actions) {
        const task = action.taskId
          ? await projectTask(m, r, action.taskId)
          : undefined;
        validate(action, seat, r, task);
        if (task) {
          if (before[task.id])
            throw new BadRequestException('Одно действие на задачу в пакете');
          before[task.id] = summary(task);
        }
      }
      const review = dto.actions.some(
        (a) => seat.permissions[a.type] === 'review',
      );
      const request = m.create(Proposal, {
        agentId: agent.id,
        agentName: agent.name,
        ownerId: agent.ownerId,
        projectId,
        requestId: dto.requestId,
        reason: dto.reason,
        actions: dto.actions,
        revision: dto.revision,
        before,
        results: [],
        accepted: [],
        status: 'pending',
        feedback: '',
        reviewerId: null,
      });
      if (!review)
        await this.apply(
          m,
          r,
          request,
          seat,
          dto.actions.map((_, i) => i),
        );
      await m.save(request);
      return { request, notify: r.project.userId };
    });
    if (res.notify)
      this.events.emit(
        res.notify,
        res.request.status === 'pending'
          ? 'approvals.changed'
          : TASKS_CHANGED_EVENT,
      );
    return res.request;
  }

  async finish(userId: number, projectId: string, taskId: string) {
    const owner = await this.db.transaction(async (m) => {
      const r = await roster(m, projectId, userId);
      const task = await projectTask(m, r, taskId);
      if (task.assigneeId !== 'user:' + userId)
        throw new ForbiddenException('Задачу может завершить её исполнитель');
      await this.tasks.update(r.project.userId, task.id, { completed: true });
      return r.project.userId;
    });
    this.events.emit(owner, TASKS_CHANGED_EVENT);
  }

  async review(userId: number, projectId: string, id: string, dto: ReviewDto) {
    const request = await this.db.transaction(async (m) => {
      const r = await roster(m, projectId, userId, true);
      const p = await m.findOneBy(Proposal, { id, projectId });
      if (!p) throw new NotFoundException();
      if (p.status !== 'pending')
        throw new ConflictException('Предложение уже рассмотрено или устарело');
      if (dto.accepted.some((i) => i >= p.actions.length))
        throw new BadRequestException();
      p.reviewerId = userId;
      p.feedback = dto.feedback;
      if (!dto.accepted.length) p.status = 'rejected';
      else {
        const agent = r.agents.find((a) => a.id === p.agentId);
        if (!agent || r.team.revision !== p.revision)
          throw new ConflictException('Права изменились');
        await this.apply(m, r, p, activeSeat(r, agent), dto.accepted);
      }
      await m.save(p);
      await enqueue(m, projectId, p.agentId, 'approval.decided', p.id);
      return p;
    });
    this.events.emit(userId, 'approvals.changed');
    if (request.status === 'applied')
      this.events.emit(userId, TASKS_CHANGED_EVENT);
    return request;
  }

  private async apply(
    m: EntityManager,
    r: Roster,
    p: Proposal,
    seat: Seat,
    indices: number[],
  ) {
    const loaded = new Map<string, Task>();
    for (const i of indices) {
      const action = p.actions[i];
      if (!action.taskId) continue;
      const task = await m.findOneBy(Task, {
        id: action.taskId,
        projectId: p.projectId,
        userId: r.project.userId,
        isOverdue: false,
      });
      if (
        !task ||
        JSON.stringify(summary(task)) !==
          JSON.stringify(p.before[action.taskId])
      ) {
        p.status = 'stale';
        p.feedback =
          'Задача изменилась. Перечитайте контекст и подготовьте новое предложение.';
        return;
      }
      validate(action, seat, r, task);
      loaded.set(task.id, task);
    }
    for (const i of indices) {
      const a = p.actions[i];
      const fields = {
        title: a.title,
        description: a.description,
        priority: a.priority,
      };
      const task = a.taskId ? loaded.get(a.taskId) : undefined;
      const owner = r.project.userId;
      const result = await agentActor.run(p.agentId, async () => {
        if (a.type === 'create')
          return this.tasks.create(owner, {
            ...fields,
            title: a.title!,
            projectId: p.projectId,
          });
        if (!task) throw new BadRequestException();
        if (a.type === 'claim' || a.type === 'assign')
          return assign(
            m,
            r,
            task,
            a.type === 'claim' ? 'agent:' + p.agentId : a.assigneeId!,
            p.agentId,
          );
        return (
          await this.tasks.update(
            owner,
            task.id,
            a.type === 'complete' ? { completed: true } : fields,
          )
        ).task;
      });
      p.results.push(summary(result));
    }
    p.status = 'applied';
    p.accepted = indices;
  }
}
