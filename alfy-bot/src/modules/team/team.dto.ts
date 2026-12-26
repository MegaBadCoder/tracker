import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsObject,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { operations } from './team.entities';
import type { Action, Operation, Permissions } from './team.entities';

export class AgentDto {
  @IsString() @Matches(/\S/) @MaxLength(64) name: string;
  @IsString() @MaxLength(8000) instructions: string;
  @IsString() @MaxLength(1024) webhook: string;
}
export class PauseDto {
  @IsBoolean() paused: boolean;
}
export class InviteDto {
  @IsString() @Matches(/^[0-9a-f]{48}$/) code: string;
}
export class RulesDto {
  @IsInt() @Min(1) revision: number;
  @IsString() @MaxLength(30000) text: string;
}
const modes = ['allow', 'review', 'deny'];
class PolicyDto implements Permissions {
  @IsIn(modes) claim: Permissions['claim'];
  @IsIn(modes) create: Permissions['create'];
  @IsIn(modes) assign: Permissions['assign'];
  @IsIn(modes) edit: Permissions['edit'];
  @IsIn(modes) complete: Permissions['complete'];
}
export class SeatDto {
  @IsBoolean() paused: boolean;
  @IsBoolean() executor: boolean;
  @IsBoolean() notifyFree: boolean;
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => PolicyDto)
  permissions: PolicyDto;
}
export class AssignmentDto {
  @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(64) assigneeId:
    | string
    | null;
}
class ActionDto implements Action {
  @IsIn(operations) type: Operation;
  @ValidateIf((_, v) => v !== undefined) @IsUUID() taskId?: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  @MaxLength(240)
  title?: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MaxLength(8000)
  description?: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(['high', 'medium', 'low'])
  priority?: 'high' | 'medium' | 'low';
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(64)
  assigneeId?: string | null;
}
export class SubmitDto {
  @IsUUID() requestId: string;
  @IsInt() @Min(1) revision: number;
  @IsString() @Matches(/\S/) @MaxLength(2000) reason: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ActionDto)
  actions: ActionDto[];
}
export class ReviewDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(0, { each: true })
  accepted: number[];
  @IsString() @MaxLength(2000) feedback: string;
}
