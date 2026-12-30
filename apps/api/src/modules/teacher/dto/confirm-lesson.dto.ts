import { IsDateString } from "class-validator";

export class ConfirmLessonDto {
  @IsDateString()
  planUpdatedAt!: string;
}
