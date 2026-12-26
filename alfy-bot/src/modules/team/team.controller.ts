import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TeamService } from './team.service';
import { WorkService } from './work.service';
import {
  AgentDto,
  AssignmentDto,
  InviteDto,
  PauseDto,
  ReviewDto,
  RulesDto,
  SeatDto,
  SubmitDto,
} from './team.dto';

type Session = { user: { sub: number } };

@UseGuards(JwtAuthGuard)
@Controller('teams')
export class TeamController {
  constructor(
    private teams: TeamService,
    private work: WorkService,
  ) {}
  @Get() dashboard(@Request() req: Session) {
    return this.teams.dashboard(req.user.sub);
  }
  @Get('pending/count')
  count(@Request() req: Session) {
    return this.teams.count(req.user.sub);
  }
  @Post('agents') create(@Request() req: Session, @Body() dto: AgentDto) {
    return this.teams.saveAgent(req.user.sub, dto);
  }
  @Put('agents/:id') save(
    @Request() req: Session,
    @Param('id') id: string,
    @Body() dto: AgentDto,
  ) {
    return this.teams.saveAgent(req.user.sub, dto, id);
  }
  @Post('agents/:id/rotate') rotate(
    @Request() req: Session,
    @Param('id') id: string,
  ) {
    return this.teams.rotate(req.user.sub, id);
  }
  @Patch('agents/:id') pause(
    @Request() req: Session,
    @Param('id') id: string,
    @Body() dto: PauseDto,
  ) {
    return this.teams.pause(req.user.sub, id, dto.paused);
  }
  @Post('join') join(@Request() req: Session, @Body() dto: InviteDto) {
    return this.teams.join(req.user.sub, dto.code);
  }
  @Get(':id') context(@Request() req: Session, @Param('id') id: string) {
    return this.teams.context(req.user.sub, id);
  }
  @Get(':id/signals')
  signals(@Request() req: Session, @Param('id') id: string) {
    return this.teams.signals(req.user.sub, id);
  }
  @Post(':id/invite') invite(@Request() req: Session, @Param('id') id: string) {
    return this.teams.invite(req.user.sub, id);
  }
  @Post(':id/agents/:agent') attach(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('agent') agent: string,
  ) {
    return this.teams.attach(req.user.sub, id, agent);
  }
  @Put(':id/agents/:agent') policy(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('agent') agent: string,
    @Body() dto: SeatDto,
  ) {
    return this.teams.policy(req.user.sub, id, agent, dto);
  }
  @Post(':id/agents/:agent/wake') wake(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('agent') agent: string,
    @Query('test') test: string,
  ) {
    return this.teams.wake(req.user.sub, id, agent, test === 'true');
  }
  @Delete(':id/members/:member') remove(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('member') member: string,
  ) {
    return this.teams.remove(req.user.sub, id, member);
  }
  @Put(':id/constitution') rules(
    @Request() req: Session,
    @Param('id') id: string,
    @Body() dto: RulesDto,
  ) {
    return this.teams.rules(req.user.sub, id, dto);
  }
  @Get(':id/tasks/:task/assignee')
  assignment(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('task') task: string,
  ) {
    return this.teams.assignment(req.user.sub, id, task);
  }
  @Post(':id/tasks/:task/complete')
  finish(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('task') task: string,
  ) {
    return this.work.finish(req.user.sub, id, task);
  }
  @Put(':id/tasks/:task/assignee') assign(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('task') task: string,
    @Body() dto: AssignmentDto,
  ) {
    return this.teams.assign(req.user.sub, id, task, dto.assigneeId);
  }
  @Post(':id/requests/:request') review(
    @Request() req: Session,
    @Param('id') id: string,
    @Param('request') request: string,
    @Body() dto: ReviewDto,
  ) {
    return this.work.review(req.user.sub, id, request, dto);
  }
}

@Controller('agent-work')
export class AgentController {
  constructor(private work: WorkService) {}
  @Get() inbox(
    @Headers('authorization') auth: string,
    @Query('projectId') id?: string,
  ) {
    return this.work.inbox(auth, id);
  }
  @Post(':id') submit(
    @Headers('authorization') auth: string,
    @Param('id') id: string,
    @Body() dto: SubmitDto,
  ) {
    return this.work.submit(auth, id, dto);
  }
}
