import { HomeworkStatus } from "@prisma/client";
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator";

export class UpdateHomeworkSubmissionDto {
  @IsInt()
  @Min(0)
  revision!: number;

  @IsEnum(HomeworkStatus)
  status!: HomeworkStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}
