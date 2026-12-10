import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Допустимые команды управления серверным таймером. */
export const TIMER_COMMAND_TYPES = [
  'start',
  'pause',
  'resume',
  'finish',
  'stop',
] as const;

/** Тип команды управления серверным таймером. */
export type TimerCommandType = (typeof TIMER_COMMAND_TYPES)[number];

/** Входной DTO для выполнения атомарной команды таймера. */
export class TimerCommandDto {
  @ApiProperty({ enum: TIMER_COMMAND_TYPES, example: 'pause' })
  @IsIn(TIMER_COMMAND_TYPES)
  type: TimerCommandType;

  @ApiPropertyOptional({ example: 'uuid-task-id' })
  @ValidateIf((o: TimerCommandDto) => o.type === 'start' || o.taskId !== undefined)
  @IsUUID()
  taskId?: string;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;

  @ApiPropertyOptional({ example: 'cmd-uuid-123' })
  @IsOptional()
  @IsString()
  commandId?: string;
}
