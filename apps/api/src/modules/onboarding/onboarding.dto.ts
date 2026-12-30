import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";
export class RegistrationPhoneDto {
  @IsString() @Length(1, 4096) bindingToken!: string;
  @IsString() @Length(1, 512) phoneCode!: string;
}
export class TeacherRegisterDto {
  @IsString() @Length(1, 4096) registrationToken!: string;
  @IsString() @Matches(/^[a-f0-9]{32}$/) invitationToken!: string;
  @IsString() @Matches(/\S/) @Length(2, 40) name!: string;
}
export class InvitationDto {
  @IsOptional() @IsString() sourceCampusId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(30) validDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(500) maxUses?: number;
}
export class InvitationQrDto {
  @IsString() @Matches(/^[a-f0-9]{32}$/) token!: string;
}
export class PlacementDto {
  @IsString() @Length(1, 128) campusId!: string;
  @IsIn(["teacher", "supervisor"]) position!: string;
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  classIds!: string[];
  @IsString() @Matches(/\S/) @Length(2, 500) reason!: string;
}
export class OnboardingActionDto {
  @IsString() @Matches(/\S/) @Length(2, 500) reason!: string;
}
