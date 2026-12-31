import { NoticeKind } from "@prisma/client";
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

export class CreateNoticeDto {
  @IsString()
  classId!: string;

  @IsOptional()
  @IsString()
  @MinLength(64)
  @MaxLength(64)
  audienceVersion?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(NoticeKind)
  kind?: NoticeKind;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  requiresConfirmation?: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;
}
