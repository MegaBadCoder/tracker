import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UserEventsPort } from './domain/user-events.port';
import { EventsController } from './events.controller';
import { InMemoryUserEventsHub } from './infrastructure/in-memory-user-events.hub';
import { TasksChangedInterceptor } from './tasks-changed.interceptor';

@Module({
  imports: [AuthModule],
  controllers: [EventsController],
  providers: [
    { provide: UserEventsPort, useClass: InMemoryUserEventsHub },
    TasksChangedInterceptor,
  ],
  exports: [UserEventsPort, TasksChangedInterceptor],
})
export class EventsModule {}
