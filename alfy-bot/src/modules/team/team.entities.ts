import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Project, User } from '../../shared/entities';

export const operations = [
  'claim',
  'create',
  'edit',
  'assign',
  'complete',
] as const;
export type Operation = (typeof operations)[number];
export type Permissions = Record<Operation, 'allow' | 'review' | 'deny'>;
export type Action = {
  type: Operation;
  taskId?: string;
  title?: string;
  description?: string;
  priority?: 'high' | 'medium' | 'low';
  assigneeId?: string | null;
};
export interface Seat {
  agentId: string;
  ownerId: number;
  permissions: Permissions;
  paused: boolean;
  executor: boolean;
  notifyFree: boolean;
}
export interface Constitution {
  text: string;
  version: number;
  date: string;
}

@Entity('project_agents')
export class Agent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() ownerId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ownerId' })
  owner: User;
  @Column() name: string;
  @Column('text') instructions: string;
  @Index({ unique: true }) @Column() tokenHash: string;
  @Column() webhook: string;
  @Column() signingKey: string;
  @Column({ default: false }) paused: boolean;
}

abstract class ProjectRecord {
  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;
}

@Entity('project_teams')
export class Team extends ProjectRecord {
  @PrimaryColumn() projectId: string;
  @Column('simple-json') users: number[];
  @Column('simple-json') agents: Seat[];
  @Column('simple-json') constitutions: Constitution[];
  @Column({ default: 1 }) revision: number;
  @Column({ default: '' }) inviteHash: string;
  @Column({ default: 0 }) inviteExpiry: number;
}

@Entity('agent_requests')
@Index(['agentId', 'requestId'], { unique: true })
export class Proposal extends ProjectRecord {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column() projectId: string;
  @Column() agentId: string;
  @Column() agentName: string;
  @Column() ownerId: number;
  @Column() requestId: string;
  @Column() revision: number;
  @Column() reason: string;
  @Column('simple-json') actions: Action[];
  @Column('simple-json') before: Record<string, TaskSummary>;
  @Column('simple-json') results: TaskSummary[];
  @Column() status: 'pending' | 'applied' | 'rejected' | 'stale';
  @Column() feedback: string;
  @Column('simple-json') accepted: number[];
  @Column('integer', { nullable: true }) reviewerId: number | null;
  @UpdateDateColumn() updatedAt: Date;
  @CreateDateColumn() createdAt: Date;
}

export interface TaskSummary {
  id: string;
  title: string;
  description: string | null;
  priority: string | null;
  assigneeId: string | null;
  completed: boolean;
  updatedAt: string;
}
export type SignalType =
  | 'task.assigned'
  | 'task.available'
  | 'approval.decided'
  | 'rules.changed'
  | 'agent.test'
  | 'agent.wake';

@Entity('agent_signals')
@Index(['status', 'nextAttempt'])
export class Signal extends ProjectRecord {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() projectId: string;
  @Column() agentId: string;
  @Column() type: SignalType;
  @Column() subjectId: string;
  @Column({ default: 0 }) attempts: number;
  @Column({ default: 0 }) nextAttempt: number;
  @Column({ default: 'pending' }) status:
    | 'pending'
    | 'sent'
    | 'failed'
    | 'cancelled'
    | 'skipped';
  @Column({ default: '' }) outcome: string;
  @CreateDateColumn() createdAt: Date;
}

export const teamEntities = [Agent, Team, Proposal, Signal];
