import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';
import { Task } from './task.entity';

/** Состояние серверной сессии помодоро-таймера. */
export type TimerSessionStatus = 'idle' | 'running' | 'paused';

@Entity('timer_sessions')
export class TimerSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  userId: number;

  @Column({ type: 'varchar', nullable: true })
  taskId: string | null;

  @Column({ type: 'varchar', default: 'idle' })
  status: TimerSessionStatus;

  @Column({ default: 0 })
  phase: number;

  @Column({ type: 'integer', default: 0 })
  phaseDurationMs: number;

  @Column({ type: 'integer', nullable: true })
  remainingMs: number | null;

  @Column({ type: 'bigint', nullable: true })
  lastStartTime: number | null;

  @Column({ type: 'integer', nullable: true })
  countTimeAfterPause: number | null;

  @Column({ type: 'datetime', nullable: true })
  expiresAt: Date | null;

  @Column({ default: false })
  isActive: boolean;

  @Column({ type: 'integer', default: 0 })
  revision: number;

  @Column({ type: 'varchar', nullable: true })
  lastCommandId: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'userId' })
  user: User;

  @ManyToOne(() => Task, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'taskId' })
  task: Task | null;
}
