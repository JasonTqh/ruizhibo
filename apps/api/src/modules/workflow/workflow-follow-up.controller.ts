import { Body, Controller, Param, Post, UseGuards } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { IsString, MaxLength, MinLength, ValidateIf } from "class-validator";
import { AuthGuard } from "../auth/auth.guard";
import { AuthUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { StudentWorkflowService } from "./student-workflow.service";

class FollowUpDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  result!: string;
}

class ConfirmArrivalDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  result?: string;
}

@Controller("teacher/workflow")
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.teacher)
export class WorkflowFollowUpController {
  constructor(private readonly workflow: StudentWorkflowService) {}

  @Post(":sessionId/steps/:stepId/students/:studentId/follow-up")
  followUp(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") sessionId: string,
    @Param("stepId") stepId: string,
    @Param("studentId") studentId: string,
    @Body() dto: FollowUpDto,
  ) {
    return this.workflow.followUp(
      user.id,
      sessionId,
      stepId,
      studentId,
      dto.result,
    );
  }

  @Post(":sessionId/steps/:stepId/students/:studentId/confirm-arrival")
  confirmArrival(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") sessionId: string,
    @Param("stepId") stepId: string,
    @Param("studentId") studentId: string,
    @Body() dto: ConfirmArrivalDto,
  ) {
    return this.workflow.confirmArrival(
      user.id,
      sessionId,
      stepId,
      studentId,
      dto.result,
    );
  }
}
