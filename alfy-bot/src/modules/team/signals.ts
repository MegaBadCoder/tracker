import { BadRequestException, Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';
import ipaddr from 'ipaddr.js';
import { DataSource, EntityManager, LessThanOrEqual } from 'typeorm';
import { Task } from '../../shared/entities';
import { Agent, Signal, SignalType, Team } from './team.entities';

export function webhookUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestException('Проверьте URL вебхука');
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !url.hostname.includes('.') ||
    isIP(url.hostname) ||
    url.hostname.includes(':')
  ) {
    throw new BadRequestException(
      'Нужен HTTPS-адрес с доменным именем без логина и пароля',
    );
  }
  return url;
}

export function publicAddress(address: string) {
  return (
    isIP(address) === 4 &&
    address !== '168.63.129.16' &&
    ipaddr.parse(address).range() === 'unicast'
  );
}

@Injectable()
export class WebhookTransport {
  async send(agent: Agent, signal: Signal): Promise<number> {
    const url = webhookUrl(agent.webhook);
    const addresses = await lookup(url.hostname, { family: 4, all: true });
    if (!addresses.length || !addresses.every((a) => publicAddress(a.address)))
      throw new Error('Недопустимый адрес');
    const body = JSON.stringify({
      id: signal.id,
      agentId: signal.agentId,
      projectId: signal.projectId,
      type: signal.type,
      subjectId: signal.subjectId,
      createdAt: signal.createdAt,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', agent.signingKey)
      .update(timestamp + '.' + body)
      .digest('hex');
    return new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method: 'POST',
          agent: false,
          family: 4,
          signal: AbortSignal.timeout(8000),
          lookup: (_name, _options, done) =>
            done(null, addresses[0].address, 4),
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            'X-Alfy-Timestamp': timestamp,
            'X-Alfy-Signature': 'sha256=' + signature,
            'Idempotency-Key': signal.id,
          },
        },
        (res) => {
          resolve(res.statusCode ?? 0);
          res.destroy();
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }
}

export async function enqueue(
  m: EntityManager,
  projectId: string,
  agentId: string,
  type: SignalType,
  subjectId = '',
) {
  const agent = await m.findOneBy(Agent, { id: agentId });
  if (!agent || agent.paused) return;
  const row = m.create(Signal, {
    projectId,
    agentId,
    type,
    subjectId,
    status: agent.webhook ? 'pending' : 'skipped',
  });
  return m.save(row);
}

@Injectable()
export class SignalDelivery {
  private busy = false;
  constructor(
    private readonly db: DataSource,
    private readonly transport: WebhookTransport,
  ) {}
  @Interval(5000)
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const jobs = await this.db.manager.find(Signal, {
        where: { status: 'pending', nextAttempt: LessThanOrEqual(Date.now()) },
        order: { createdAt: 'ASC' },
        take: 8,
      });
      await Promise.allSettled(jobs.map((j) => this.deliver(j)));
    } finally {
      this.busy = false;
    }
  }

  private async deliver(job: Signal) {
    const agent = await this.db.manager.transaction(async (m) => {
      const claimed = await m.update(
        Signal,
        {
          id: job.id,
          status: 'pending',
          nextAttempt: LessThanOrEqual(Date.now()),
        },
        { nextAttempt: Date.now() + 60000, attempts: job.attempts + 1 },
      );
      if (!claimed.affected) return;
      if (job.attempts >= 5) {
        await m.update(Signal, job.id, {
          status: 'failed',
          attempts: job.attempts,
          outcome: 'Лимит попыток',
        });
        return;
      }
      const team = await m.findOneBy(Team, { projectId: job.projectId });
      const seat = team?.agents.find(
        (a) => a.agentId === job.agentId && !a.paused,
      );
      const target =
        seat &&
        (await m.findOneBy(Agent, {
          id: seat.agentId,
          ownerId: seat.ownerId,
          paused: false,
        }));
      const available = job.type === 'task.available';
      let valid = !!target?.webhook;
      if (available || job.type === 'task.assigned') {
        const task = await m.findOneBy(Task, {
          id: job.subjectId,
          projectId: job.projectId,
          completed: false,
          isOverdue: false,
        });
        valid =
          valid &&
          !!task &&
          (available
            ? !!seat?.executor &&
              seat.notifyFree &&
              seat.permissions.claim !== 'deny' &&
              !task.assigneeId
            : task.assigneeId === 'agent:' + job.agentId);
      }
      if (valid) return target;
      await m.update(Signal, job.id, { status: 'cancelled' });
    });
    if (!agent) return;
    let status = 0;
    try {
      status = await this.transport.send(agent, job);
    } catch {
      status = 0;
    }
    const ok = status >= 200 && status < 300;
    const retry =
      (!status || status === 408 || status === 429 || status >= 500) &&
      job.attempts < 4;
    await this.db.manager.update(
      Signal,
      { id: job.id, status: 'pending', attempts: job.attempts + 1 },
      {
        status: ok ? 'sent' : retry ? 'pending' : 'failed',
        outcome: status ? 'HTTP ' + status : 'Ошибка сети или адреса',
        nextAttempt: retry
          ? Date.now() + [15000, 60000, 300000, 1800000][job.attempts]
          : 0,
      },
    );
  }
}
