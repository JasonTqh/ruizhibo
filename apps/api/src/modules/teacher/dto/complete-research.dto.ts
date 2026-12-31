import { ArrayUnique, IsArray, IsString, MinLength } from "class-validator";

export class CompleteResearchDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  attendedIds!: string[];

  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  absentIds!: string[];
}
