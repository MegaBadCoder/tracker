import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { TaskModule } from '../task/task.module';
import { AuthModule } from '../auth/auth.module';
import { TeamController, AgentController } from './team.controller';
import { TeamService } from './team.service';
import { WorkService } from './work.service';
import { AvailableTasks } from './available';
import { SignalDelivery, WebhookTransport } from './signals';

@Module({
  imports: [AuthModule, TaskModule, EventsModule],
  controllers: [TeamController, AgentController],
  providers: [
    TeamService,
    WorkService,
    AvailableTasks,
    SignalDelivery,
    WebhookTransport,
  ],
})
export class TeamModule {}
