import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Task,
  TaskDependency,
  PomodoroConfig,
  TimerSession,
  DaySnapshot,
  User,
  Link,
  Goal,
  Project,
  BoardGroup,
  Sprint,
  Release,
  ProjectColumn,
} from '../../shared/entities';
import { AuthModule } from '../auth/auth.module';
import { UserModule } from '../user/user.module';
import { NotificationModule } from '../notification/notification.module';
import { EventsModule } from '../events/events.module';
import { TaskRepositoryPort } from './domain/task-repository.port';
import { TaskLinkPort } from './domain/task-link.port';
import { TimerSessionRepositoryPort } from './domain/timer-session-repository.port';
import { NotificationPort } from './domain/notification.port';
import { TelegramUserLookupPort } from './domain/telegram-user-lookup.port';
import { TypeOrmTaskRepository } from './infrastructure/typeorm-task.repository';
import { TypeOrmTaskLinkRepository } from './infrastructure/typeorm-task-link.repository';
import { UserSettingsPort } from './domain/user-settings.port';
import { TypeOrmUserSettingsAdapter } from './infrastructure/typeorm-user-settings.adapter';
import { ProjectTypeQueryPort } from './domain/project-type.port';
import { TypeOrmProjectTypeAdapter } from './infrastructure/typeorm-project-type.adapter';
import { BoardGroupQueryPort } from './domain/board-group-query.port';
import { TypeOrmBoardGroupQueryAdapter } from './infrastructure/typeorm-board-group-query.adapter';
import { SprintQueryPort } from './domain/sprint-query.port';
import { TypeOrmSprintQueryAdapter } from './infrastructure/typeorm-sprint-query.adapter';
import { ReleaseQueryPort } from './domain/release-query.port';
import { TypeOrmReleaseQueryAdapter } from './infrastructure/typeorm-release-query.adapter';
import { TaskNumberPort } from './domain/task-number.port';
import { TypeOrmTaskNumberAdapter } from './infrastructure/typeorm-task-number.adapter';
import { TypeOrmTimerSessionRepository } from './infrastructure/typeorm-timer-session.repository';
import { TelegramNotificationAdapter } from './infrastructure/telegram-notification.adapter';
import { TelegramUserLookupAdapter } from './infrastructure/telegram-user-lookup.adapter';
import { CompositeNotificationAdapter } from './infrastructure/composite-notification.adapter';
import { WebPushNotificationAdapter } from '../notification/web-push-notification.adapter';
import { isTelegramEnabled } from '../../shared/config/telegram-enabled';
import { TimerExpiryScheduler } from './infrastructure/timer-expiry.scheduler';
import { OverdueRecurringScheduler } from './infrastructure/overdue-recurring.scheduler';
import { DaySnapshotService } from './day-snapshot.service';
import { DaySnapshotRepositoryPort } from './domain/day-snapshot-repository.port';
import { TypeOrmDaySnapshotRepository } from './infrastructure/typeorm-day-snapshot.repository';
import { TaskService } from './task.service';
import { TimerSessionService } from './timer-session.service';
import { OverdueRecurringService } from './overdue-recurring.service';
import { TaskController } from './task.controller';
import { TaskGoalQueryPort } from './domain/task-goal-query.port';
import { TaskDependencyPort } from './domain/task-dependency.port';
import { TypeOrmTaskDependencyRepository } from './infrastructure/typeorm-task-dependency.repository';
import { TaskDependencyService } from './task-dependency.service';
import { TaskDependencyController } from './task-dependency.controller';

const notificationProviders = isTelegramEnabled()
  ? [
      { provide: NotificationPort, useClass: CompositeNotificationAdapter },
      TelegramNotificationAdapter,
    ]
  : [{ provide: NotificationPort, useExisting: WebPushNotificationAdapter }];

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Task,
      TaskDependency,
      PomodoroConfig,
      TimerSession,
      DaySnapshot,
      User,
      Link,
      Goal,
      Project,
      BoardGroup,
      Sprint,
      Release,
      ProjectColumn,
    ]),
    AuthModule,
    UserModule,
    NotificationModule,
    EventsModule,
  ],
  controllers: [TaskController, TaskDependencyController],
  providers: [
    DaySnapshotService,
    {
      provide: DaySnapshotRepositoryPort,
      useClass: TypeOrmDaySnapshotRepository,
    },
    TaskDependencyService,
    { provide: TaskDependencyPort, useClass: TypeOrmTaskDependencyRepository },
    { provide: TaskRepositoryPort, useClass: TypeOrmTaskRepository },
    { provide: TaskLinkPort, useClass: TypeOrmTaskLinkRepository },
    {
      provide: TimerSessionRepositoryPort,
      useClass: TypeOrmTimerSessionRepository,
    },
    { provide: UserSettingsPort, useClass: TypeOrmUserSettingsAdapter },
    { provide: ProjectTypeQueryPort, useClass: TypeOrmProjectTypeAdapter },
    { provide: BoardGroupQueryPort, useClass: TypeOrmBoardGroupQueryAdapter },
    { provide: SprintQueryPort, useClass: TypeOrmSprintQueryAdapter },
    { provide: ReleaseQueryPort, useClass: TypeOrmReleaseQueryAdapter },
    { provide: TaskNumberPort, useClass: TypeOrmTaskNumberAdapter },
    ...notificationProviders,
    {
      provide: TelegramUserLookupPort,
      useClass: TelegramUserLookupAdapter,
    },
    TaskService,
    TimerSessionService,
    TimerExpiryScheduler,
    OverdueRecurringService,
    OverdueRecurringScheduler,
    { provide: TaskGoalQueryPort, useExisting: TaskService },
  ],
  exports: [TaskService, TaskRepositoryPort, TaskGoalQueryPort, TaskNumberPort],
})
export class TaskModule {}
