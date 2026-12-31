import { PickupHandoffStatus, PickupRelationship } from "@prisma/client";
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

export class LeaveStudentDto {
  // The three fields travel together. Older clients omit all three.
  @IsOptional()
  @Matches(/^[a-zA-Z0-9_-]{16,80}$/)
  operationId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  classId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @IsEnum(PickupHandoffStatus)
  status: PickupHandoffStatus = PickupHandoffStatus.normal;

  @IsOptional()
  @IsIn(["guardian", "authorized_person"])
  pickupPersonType?: "guardian" | "authorized_person";

  @IsOptional()
  @IsString()
  @MinLength(1)
  pickupPersonId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  temporaryName?: string;

  @IsOptional()
  @IsEnum(PickupRelationship)
  temporaryRelationship?: PickupRelationship;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9+\-() ]{6,30}$/)
  temporaryPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  exceptionReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  resolution?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  remark?: string;
}
