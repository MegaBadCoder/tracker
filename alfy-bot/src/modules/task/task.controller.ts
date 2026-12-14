import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Put,
  Request,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtOrApiTokenGuard } from '../auth/guards/jwt-or-api-token.guard';
import {
  CLIENT_ID_HEADER,
  TasksChangedInterceptor,
} from '../events/tasks-changed.interceptor';
import { JwtPayload } from '../auth/strategies/jwt.strategy';
import { buildAgenda, buildSchedule } from './domain/task-agenda';
import { TaskService, UpdateTaskResponse } from './task.service';
import { DaySnapshotService } from './day-snapshot.service';
import { TimerSessionService } from './timer-session.service';
import { OverdueRecurringService } from './overdue-recurring.service';
import { UserSettingsPort } from './domain/user-settings.port';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { SetTaskGoalsDto } from './dto/set-task-goals.dto';
import { UpdateChecklistDto } from './dto/update-checklist.dto';
import { UpdatePomodoroConfigDto } from './dto/update-pomodoro-config.dto';
import { TimerCommandDto } from './dto/timer-command.dto';
import { ReorderInboxTasksDto } from './dto/reorder-inbox-tasks.dto';
import { MoveTaskToInboxDto } from './dto/move-task-inbox.dto';
import { MaterializeOccurrenceDto } from './dto/materialize-occurrence.dto';

interface AuthRequest extends Request {
  user: JwtPayload;
}

function isCalendarDay(value: string): boolean {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

@ApiTags('tasks')
@ApiBearerAuth()
@UseGuards(JwtOrApiTokenGuard)
@UseInterceptors(TasksChangedInterceptor)
@Controller('tasks')
export class TaskController {
  constructor(
    private readonly taskService: TaskService,
    private readonly daySnapshots: DaySnapshotService,
    private readonly timerService: TimerSessionService,
    private readonly overdueService: OverdueRecurringService,
    private readonly userSettings: UserSettingsPort,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Список задач пользователя' })
  async getAll(@Request() req: AuthRequest) {
    return this.taskService.getAll(req.user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Создать задачу' })
  async create(@Request() req: AuthRequest, @Body() dto: CreateTaskDto) {
    return this.taskService.create(req.user.sub, dto);
  }

  // Dev-only: trigger overdue-recurring cron for current user immediately
  @Post('_dev/process-overdue')
  @ApiOperation({
    summary: 'DEV: запустить overdue-recurring обработку прямо сейчас',
  })
  async processOverdueDev(@Request() req: AuthRequest) {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('Dev-only endpoint');
    }
    const userId = req.user.sub;
    const tz = await this.userSettings.getTimezone(userId);
    await this.overdueService.processForUser(userId, tz, new Date());
    return { ok: true, userId, tz };
  }

  // Timer routes must be before :id routes to avoid route conflicts
  @Get('timer')
  @ApiOperation({ summary: 'Получить актуальный снимок таймера' })
  async getActiveTimer(@Request() req: AuthRequest) {
    return this.timerService.getSnapshot(req.user.sub);
  }

  @Post('timer/command')
  @ApiOperation({ summary: 'Выполнить команду управления таймером' })
  async executeTimerCommand(
    @Request() req: AuthRequest,
    @Body() dto: TimerCommandDto,
    @Headers(CLIENT_ID_HEADER) originClientId?: string,
  ) {
    return this.timerService.executeCommand(req.user.sub, dto, originClientId);
  }

  // Inbox reorder/move routes must be before :id routes to avoid route conflicts
  @Patch('reorder')
  @ApiOperation({ summary: 'Переупорядочить задачи в Inbox' })
  async reorderInbox(
    @Request() req: AuthRequest,
    @Body() dto: ReorderInboxTasksDto,
  ) {
    return this.taskService.reorderInboxTasks(req.user.sub, dto);
  }

  @Get('agenda')
  @ApiOperation({ summary: 'Задачи со статусом в часовом поясе пользователя' })
  async agenda(@Request() req: AuthRequest) {
    const userId = req.user.sub;
    const tasks = await this.taskService.getAll(userId);
    const timezone = await this.userSettings.getTimezone(userId);
    return buildAgenda(tasks, timezone, new Date());
  }

  @Get('schedule')
  @ApiOperation({ summary: 'Расписание с прогнозом повторений за период' })
  async schedule(
    @Request() req: AuthRequest,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (
      !isCalendarDay(from) ||
      !isCalendarDay(to) ||
      from > to ||
      Date.parse(to) - Date.parse(from) >= 366 * 86_400_000
    ) {
      throw new BadRequestException(
        'Укажите период до 366 дней в формате ГГГГ-ММ-ДД',
      );
    }
    const userId = req.user.sub;
    const tasks = await this.taskService.getAll(userId);
    const timezone = await this.userSettings.getTimezone(userId);
    return buildSchedule(tasks, timezone, new Date(), from, to);
  }

  @Get('day-snapshots/:day')
  @ApiOperation({ summary: 'План и итог календарного дня' })
  async getDaySnapshots(
    @Request() req: AuthRequest,
    @Param('day') day: string,
  ) {
    if (!isCalendarDay(day)) {
      throw new BadRequestException('Укажите дату в формате ГГГГ-ММ-ДД');
    }
    return this.daySnapshots.getDay(req.user.sub, day);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Получить задачу пользователя' })
  async getOne(
    @Request() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.taskService.getOne(req.user.sub, id);
  }

  @Patch(':id/move-to-inbox')
  @ApiOperation({ summary: 'Переместить задачу в Inbox' })
  async moveToInbox(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: MoveTaskToInboxDto,
  ) {
    return this.taskService.moveToInbox(req.user.sub, id, dto);
  }

  @Put(':id/checklist')
  @ApiOperation({ summary: 'Заменить чеклист задачи' })
  async updateChecklist(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: UpdateChecklistDto,
  ) {
    return this.taskService.updateChecklist(req.user.sub, id, dto);
  }

  @Put(':id/goals')
  @ApiOperation({ summary: 'Заменить набор целей задачи' })
  async setGoals(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: SetTaskGoalsDto,
  ) {
    return this.taskService.replaceGoalLinks(req.user.sub, id, dto.goalIds);
  }

  @Put(':id/pomodoro-config')
  @ApiOperation({ summary: 'Обновить/создать помодоро-конфигурацию' })
  async updatePomodoroConfig(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: UpdatePomodoroConfigDto,
  ) {
    return this.taskService.updatePomodoroConfig(req.user.sub, id, dto);
  }

  @Delete(':id/pomodoro-config')
  @ApiOperation({ summary: 'Удалить помодоро-конфигурацию' })
  async deletePomodoroConfig(
    @Request() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.taskService.updatePomodoroConfig(req.user.sub, id, null);
  }

  @Post(':id/materialize')
  @ApiOperation({
    summary: 'Проявить виртуальное вхождение повторяющейся задачи',
  })
  async materialize(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: MaterializeOccurrenceDto,
  ) {
    return this.taskService.materializeOccurrence(req.user.sub, id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Обновить задачу' })
  async update(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
  ): Promise<UpdateTaskResponse> {
    return this.taskService.update(req.user.sub, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Удалить задачу' })
  async delete(@Request() req: AuthRequest, @Param('id') id: string) {
    return this.taskService.delete(req.user.sub, id);
  }

  @Patch(':id/pomodoro')
  @ApiOperation({
    summary:
      'Инкремент выполненных помодоро; автозакрывает задачу при достижении цели',
  })
  async incrementPomodoro(
    @Request() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: { increment: number },
  ): Promise<UpdateTaskResponse> {
    return this.taskService.incrementPomodoro(req.user.sub, id, body.increment);
  }
}
