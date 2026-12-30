import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class CheckoutResultDto {
  @Matches(/^[a-zA-Z0-9_-]{16,80}$/)
  operationId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  classId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;
}
