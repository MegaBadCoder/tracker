import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DaySnapshotService } from '../day-snapshot.service';
import { OverdueRecurringService } from '../overdue-recurring.service';

@Injectable()
export class OverdueRecurringScheduler {
  constructor(
    private readonly service: OverdueRecurringService,
    private readonly snapshots: DaySnapshotService,
  ) {}

  @Cron('* * * * *')
  async run(): Promise<void> {
    const now = new Date();
    try {
      await this.snapshots.captureDue(now);
    } finally {
      if (now.getUTCMinutes() === 0) {
        await this.service.processAllUsersAtMidnight(now);
      }
    }
  }
}
