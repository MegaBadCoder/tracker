import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';
import { PomodoroConfig } from './pomodoro-config.entity';
import { Project } from './project.entity';
import { ProjectColumn } from './project-column.entity';
import { BoardGroup } from './board-group.entity';
import { Sprint } from './sprint.entity';
import { Release } from './release.entity';
import type { ChecklistData } from '../types/checklist.types';
import type { RecurrenceRule } from '../types/recurrence.types';

@Entity('tasks')
@Index('IDX_task_project_number', ['projectId', 'number'], {
  unique: true,
  where: 'number IS NOT NULL',
})
export class Task {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: number;

  @Column()
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ default: false })
  completed: boolean;

  @Column({ type: 'text', nullable: true })
  priority: string | null;

  @Column({ type: 'datetime', nullable: true })
  dueDate: Date | null;

  @Column({ type: 'datetime', nullable: true })
  recurrenceAnchorDate: Date | null;

  @Column({ type: 'datetime', nullable: true })
  deadline: Date | null;

  @Column({ type: 'integer', nullable: true })
  durationMinutes: number | null;

  @Column({ type: 'text', nullable: true })
  location: string | null;

  @Column('simple-json', { nullable: true })
  tags: string[] | null;

  @Column({ type: 'text', nullable: true })
  projectId: string | null;

  @Column({ type: 'text', nullable: true })
  assigneeId?: string | null;

  @Column({ type: 'text', nullable: true })
  columnId: string | null;

  @Column({ type: 'text', nullable: true })
  groupId: string | null;

  @Column({ type: 'text', nullable: true })
  sprintId: string | null;

  @Column({ type: 'text', nullable: true })
  releaseId: string | null;

  @Column({ type: 'integer', nullable: true })
  number: number | null;

  @Column({ type: 'integer', default: 0 })
  order: number;

  @Column('simple-json', { nullable: true })
  checklist: ChecklistData | null;

  @Column('simple-json', { nullable: true })
  recurrence: RecurrenceRule | null;

  @Column({ type: 'integer', default: 0 })
  recurringCompletedCount: number;

  @Column({ nullable: true })
  recurringParentId: string | null;

  @Column({ type: 'boolean', default: false })
  isAutoCreated: boolean;

  @Column({ type: 'boolean', default: false })
  isOverdue: boolean;

  @Column({ type: 'simple-enum', enum: ['shift', 'freeze'], default: 'shift' })
  onMissed: 'shift' | 'freeze';

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'userId' })
  user: User;

  @ManyToOne(() => Project, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'projectId' })
  project: Project | null;

  @ManyToOne(() => ProjectColumn, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'columnId' })
  column: ProjectColumn | null;

  @ManyToOne(() => BoardGroup, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'groupId' })
  group: BoardGroup | null;

  @ManyToOne(() => Sprint, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'sprintId' })
  sprint: Sprint | null;

  @ManyToOne(() => Release, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'releaseId' })
  release: Release | null;

  @ManyToOne(() => Task, { nullable: true })
  @JoinColumn({ name: 'recurringParentId' })
  recurringParent: Task | null;

  @OneToOne(() => PomodoroConfig, (config) => config.task, {
    cascade: true,
    eager: true,
  })
  pomodoroConfig: PomodoroConfig | null;

  /** Not a column — populated by TaskService when returning to clients. */
  goalIds?: number[];
}
