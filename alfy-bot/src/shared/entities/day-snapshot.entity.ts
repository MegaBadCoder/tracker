import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from './user.entity';

/** Положение задачи в календаре на момент фиксации. Время задано в минутах от местной полуночи. */
export interface DaySnapshotItem {
  taskId: string;
  title: string;
  projectId: string | null;
  startMinutes: number | null;
  durationMinutes: number;
  completed: boolean;
  isVirtual: boolean;
  missed?: boolean;
  recurrenceAnchorDate?: string | null;
  seriesId: string | null;
}

@Entity('day_snapshots')
export class DaySnapshot {
  @PrimaryColumn()
  userId: number;

  @PrimaryColumn()
  day: string;

  @PrimaryColumn({ type: 'varchar' })
  kind: 'plan' | 'result';

  @Column()
  timezone: string;

  @Column()
  capturedAt: Date;

  @Column('simple-json')
  items: DaySnapshotItem[];

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;
}
