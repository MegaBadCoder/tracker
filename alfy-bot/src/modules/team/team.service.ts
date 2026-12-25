import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource, EntityManager, In, MoreThan } from 'typeorm';
import { Project, Task } from '../../shared/entities';
import {
  TASKS_CHANGED_EVENT,
  UserEventsPort,
} from '../events/domain/user-events.port';
import { Agent, Team, Signal, Proposal } from './team.entities';
import { AgentDto, RulesDto, SeatDto } from './team.dto';
import { assign, projectTask, roster, summary } from './roster';
import { enqueue, webhookUrl } from './signals';

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
function publicAgent({ id, name, instructions, webhook, paused }: Agent) {
  return { id, name, instructions, webhook, paused };
}

async function revise(m: EntityManager, t: Team) {
  t.revision++;
  await m.save(t);
  await m.update(
    Proposal,
    { projectId: t.projectId, status: 'pending' },
    {
      status: 'stale',
      feedback: 'Состав проекта или правила изменились. Перечитайте контекст.',
    },
  );
}

@Injectable()
export class TeamService {
  constructor(
    private db: DataSource,
    private events: UserEventsPort,
  ) {}
  async count(userId: number) {
    const count = await this.db
      .getRepository(Proposal)
      .createQueryBuilder('proposal')
      .innerJoin('proposal.project', 'project')
      .where('project.userId = :userId AND proposal.status = :status', {
        userId,
        status: 'pending',
      })
      .getCount();
    return { count };
  }
  async dashboard(userId: number) {
    const joined = (
      await this.db.manager.find(Team, {
        select: { projectId: true, users: true },
      })
    )
      .filter((t) => t.users.includes(userId))
      .map((t) => t.projectId);
    const projects = await this.db.manager.find(Project, {
      where: [{ userId }, { id: In(joined) }],
      select: { id: true, title: true, userId: true },
    });
    const agents = await this.db.manager.findBy(Agent, { ownerId: userId });
    const pending = await this.db.manager.find(Proposal, {
      where: {
        projectId: In(
          projects.filter((p) => p.userId === userId).map((p) => p.id),
        ),
        status: 'pending',
      },
      select: { projectId: true, id: true },
    });
    return {
      userId,
      projects: projects.map((p) => ({
        ...p,
        pending: pending.filter((q) => q.projectId === p.id).length,
      })),
      agents: agents.map(publicAgent),
    };
  }
  async saveAgent(ownerId: number, dto: AgentDto, id?: string) {
    const webhook = dto.webhook ? webhookUrl(dto.webhook).href : '';
    return this.db.transaction(async (m) => {
      const agent = id
        ? await m.findOneBy(Agent, { id, ownerId })
        : m.create(Agent, { ownerId, paused: false });
      if (!agent) throw new NotFoundException();
      const token = 'ag_' + randomBytes(32).toString('hex');
      if (!id) agent.tokenHash = digest(token);
      const rotate = !id || webhook !== agent.webhook;
      if (rotate) {
        agent.signingKey = randomBytes(32).toString('hex');
        if (id)
          await m.update(
            Signal,
            { agentId: id, status: 'pending' },
            { status: 'cancelled' },
          );
      }
      Object.assign(agent, {
        name: dto.name.trim(),
        instructions: dto.instructions,
        webhook,
      });
      await m.save(agent);
      return {
        ...publicAgent(agent),
        token: !id ? token : undefined,
        signingKey: rotate && webhook ? agent.signingKey : undefined,
      };
    });
  }
  async rotate(ownerId: number, id: string) {
    const token = 'ag_' + randomBytes(32).toString('hex');
    const signingKey = randomBytes(32).toString('hex');
    const result = await this.db.manager.update(
      Agent,
      { ownerId, id },
      { tokenHash: digest(token), signingKey },
    );
    if (!result.affected) throw new NotFoundException();
    return { token, signingKey };
  }
  async pause(ownerId: number, id: string, paused: boolean) {
    return this.db.transaction(async (m) => {
      const result = await m.update(Agent, { ownerId, id }, { paused });
      if (!result.affected) throw new NotFoundException();
      if (paused) {
        await m.update(
          Signal,
          { agentId: id, status: 'pending' },
          { status: 'cancelled' },
        );
        await m.update(
          Proposal,
          { agentId: id, status: 'pending' },
          { status: 'stale' },
        );
      }
      return { paused };
    });
  }
  async authenticate(m: EntityManager, auth: string) {
    if (!/^Bearer ag_[a-f0-9]{64}$/.test(auth))
      throw new UnauthorizedException();
    const agent = await m.findOneBy(Agent, {
      tokenHash: digest(auth.slice(7)),
      paused: false,
    });
    if (!agent) throw new UnauthorizedException();
    return agent;
  }
  async context(userId: number, projectId: string) {
    return this.db.transaction(async (m) => {
      const r = await roster(m, projectId, userId);
      const { team, project, members, isOwner } = r;
      const tasks = await m.find(Task, {
        where: {
          userId: project.userId,
          projectId,
          completed: false,
          isOverdue: false,
        },
        order: { createdAt: 'DESC' },
      });
      const pending = await m.findBy(Proposal, {
        projectId,
        status: 'pending',
      });
      const history = await m.find(Proposal, {
        where: { projectId },
        order: { updatedAt: 'DESC' },
        take: 40,
      });
      const signals = await m.find(Signal, {
        where: { projectId },
        order: { createdAt: 'DESC' },
        take: 40,
      });
      return {
        isOwner,
        projectId,
        ownerId: project.userId,
        members,
        seats: team.agents,
        revision: team.revision,
        constitutions: team.constitutions,
        tasks: tasks.map(summary),
        requests: [
          ...pending,
          ...history.filter((p) => p.status !== 'pending'),
        ],
        signals,
      };
    });
  }
  async signals(userId: number, projectId: string) {
    await roster(this.db.manager, projectId, userId);
    return this.db.manager.find(Signal, {
      where: { projectId },
      order: { createdAt: 'DESC' },
      take: 40,
    });
  }
  async invite(userId: number, id: string) {
    return this.db.transaction(async (m) => {
      const { team } = await roster(m, id, userId, true);
      const code = randomBytes(24).toString('hex');
      team.inviteHash = digest(code);
      team.inviteExpiry = Date.now() + 86400000;
      await m.save(team);
      return { code };
    });
  }
  async join(userId: number, code: string) {
    return this.db.transaction(async (m) => {
      const team = await m.findOneBy(Team, {
        inviteHash: digest(code),
        inviteExpiry: MoreThan(Date.now()),
      });
      if (!team)
        throw new NotFoundException('Приглашение истекло или уже использовано');
      const p = await m.findOneByOrFail(Project, { id: team.projectId });
      if (userId === p.userId || team.users.includes(userId))
        throw new ConflictException('Вы уже в проекте');
      team.users.push(userId);
      team.inviteHash = '';
      await revise(m, team);
      return { projectId: p.id };
    });
  }
  async attach(userId: number, id: string, agentId: string) {
    return this.db.transaction(async (m) => {
      const { team, isOwner } = await roster(m, id, userId);
      if (!(await m.existsBy(Agent, { id: agentId, ownerId: userId })))
        throw new NotFoundException();
      if (team.agents.some((s) => s.agentId === agentId))
        throw new ConflictException();
      team.agents.push({
        agentId,
        ownerId: userId,
        paused: !isOwner,
        executor: true,
        notifyFree: false,
        permissions: {
          claim: 'review',
          create: 'review',
          edit: 'review',
          complete: 'review',
          assign: 'deny',
        },
      });
      if (isOwner) await revise(m, team);
      else await m.save(team);
    });
  }
  async policy(userId: number, id: string, agentId: string, dto: SeatDto) {
    return this.db.transaction(async (m) => {
      const { team } = await roster(m, id, userId, true);
      const seat = team.agents.find((s) => s.agentId === agentId);
      if (!seat) throw new NotFoundException();
      Object.assign(seat, {
        permissions: dto.permissions,
        executor: dto.executor,
        notifyFree: dto.executor && dto.notifyFree,
        paused: dto.paused,
      });
      if (!seat.executor)
        await m.update(
          Task,
          { projectId: id, assigneeId: 'agent:' + agentId },
          { assigneeId: null },
        );
      if (seat.paused)
        await m.update(
          Signal,
          { projectId: id, agentId, status: 'pending' },
          { status: 'cancelled' },
        );
      await revise(m, team);
      if (!seat.paused) await enqueue(m, id, agentId, 'rules.changed');
    });
  }
  async remove(userId: number, id: string, member: string) {
    const owner = await this.db.transaction(async (m) => {
      const { team, project, isOwner, members } = await roster(m, id, userId);
      const target = members.find((x) => x.id === member);
      if (
        !target ||
        (!isOwner && target.ownerId !== userId) ||
        member === 'user:' + project.userId
      )
        throw new ForbiddenException();
      if (target.kind === 'user')
        team.users = team.users.filter((u) => u !== target.ownerId);
      const removed = team.agents.filter((s) =>
        target.kind === 'user'
          ? s.ownerId === target.ownerId
          : 'agent:' + s.agentId === member,
      );
      team.agents = team.agents.filter((s) => !removed.includes(s));
      await m.update(
        Task,
        {
          projectId: id,
          assigneeId: In([member, ...removed.map((s) => 'agent:' + s.agentId)]),
        },
        { assigneeId: null },
      );
      await m.update(
        Signal,
        {
          projectId: id,
          agentId: In(removed.map((s) => s.agentId)),
          status: 'pending',
        },
        { status: 'cancelled' },
      );
      await revise(m, team);
      return project.userId;
    });
    this.events.emit(owner, TASKS_CHANGED_EVENT);
  }
  async rules(userId: number, id: string, dto: RulesDto) {
    return this.db.transaction(async (m) => {
      const { team } = await roster(m, id, userId, true);
      if (team.revision !== dto.revision)
        throw new ConflictException('Обновите проект перед сохранением');
      team.constitutions.unshift({
        text: dto.text,
        version: team.constitutions.length + 1,
        date: new Date().toISOString(),
      });
      await revise(m, team);
      for (const s of team.agents)
        if (!s.paused) await enqueue(m, id, s.agentId, 'rules.changed');
    });
  }
  async assignment(userId: number, id: string, taskId: string) {
    const r = await roster(this.db.manager, id, userId);
    const task = await projectTask(this.db.manager, r, taskId);
    return { members: r.members, assigneeId: task.assigneeId };
  }
  async assign(
    userId: number,
    id: string,
    taskId: string,
    assigneeId: string | null,
  ) {
    const result = await this.db.transaction(async (m) => {
      const r = await roster(m, id, userId);
      const task = await projectTask(m, r, taskId);
      if (
        !r.isOwner &&
        !(
          (!task.assigneeId && assigneeId === 'user:' + userId) ||
          (task.assigneeId === 'user:' + userId && assigneeId === null)
        )
      )
        throw new ForbiddenException(
          'Можно взять свободную задачу или снять своё назначение',
        );
      return {
        owner: r.project.userId,
        task: summary(await assign(m, r, task, assigneeId)),
      };
    });
    this.events.emit(result.owner, TASKS_CHANGED_EVENT);
    return result.task;
  }
  async wake(userId: number, id: string, agentId: string, test: boolean) {
    return this.db.transaction(async (m) => {
      const r = await roster(m, id, userId);
      const seat = r.team.agents.find(
        (s) => s.agentId === agentId && !s.paused,
      );
      if (!seat || (!r.isOwner && seat.ownerId !== userId))
        throw new ForbiddenException();
      const agent = r.agents.find((a) => a.id === agentId);
      if (!agent?.webhook || agent.paused)
        throw new BadRequestException('Настройте вебхук и включите агента');
      if (
        await m.existsBy(Signal, {
          agentId,
          projectId: id,
          createdAt: MoreThan(new Date(Date.now() - 10000)),
          type: test ? 'agent.test' : 'agent.wake',
        })
      )
        throw new ConflictException('Сигнал уже отправлен');
      return enqueue(m, id, agentId, test ? 'agent.test' : 'agent.wake');
    });
  }
}
