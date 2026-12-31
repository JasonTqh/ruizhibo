import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { Request } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { AuthUser } from "../auth/auth.types";
import {
  InvitationDto,
  InvitationQrDto,
  OnboardingActionDto,
  PlacementDto,
  RegistrationPhoneDto,
  TeacherRegisterDto,
} from "./onboarding.dto";
import { OnboardingService } from "./onboarding.service";
@Controller("auth")
export class TeacherRegistrationController {
  constructor(private readonly onboarding: OnboardingService) {}
  @Get("teacher-registration-config")
  config() {
    return {
      data: {
        centralEnabled: process.env.CENTRAL_TRAINING_ENABLED === "true",
        enabled:
          process.env.TEACHER_SELF_REGISTRATION_ENABLED === "true" &&
          process.env.CENTRAL_TRAINING_ENABLED === "true",
      },
    };
  }
  @Post("teacher-registration-phone")
  phone(@Body() dto: RegistrationPhoneDto, @Req() req: Request) {
    return this.onboarding.phone(
      dto.bindingToken,
      dto.phoneCode,
      req.ip ?? "unknown",
    );
  }
  @Post("teacher-register")
  register(@Body() dto: TeacherRegisterDto, @Req() req: Request) {
    return this.onboarding.register(dto, req.ip ?? "unknown");
  }
}
@Controller("admin/onboarding")
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.admin)
export class OnboardingAdminController {
  constructor(private readonly onboarding: OnboardingService) {}
  @Get("teachers") teachers() {
    return this.onboarding.teachers();
  }
  @Get("teachers/:id/history") history(@Param("id") id: string) {
    return this.onboarding.history(id);
  }
  @Post("teachers/:id/training") initialize(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.onboarding.initialize(user.id, id);
  }
  @Post("teachers/:id/placement") place(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: PlacementDto,
  ) {
    return this.onboarding.place(user.id, id, dto);
  }
  @Post("teachers/:id/suspend") suspend(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: OnboardingActionDto,
  ) {
    return this.onboarding.restrict(user.id, id, "suspended", dto.reason);
  }
  @Post("teachers/:id/withdraw") withdraw(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: OnboardingActionDto,
  ) {
    return this.onboarding.restrict(user.id, id, "withdrawn", dto.reason);
  }
  @Get("invitations") invitations() {
    return this.onboarding.invitations();
  }
  @Post("invitations") invite(
    @CurrentUser() user: AuthUser,
    @Body() dto: InvitationDto,
  ) {
    return this.onboarding.createInvitation(user.id, dto);
  }
  @Post("invitations/:id/qrcode") qr(
    @Param("id") id: string,
    @Body() dto: InvitationQrDto,
  ) {
    return this.onboarding.qr(id, dto.token);
  }
  @Post("invitations/:id/revoke") revoke(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.onboarding.revokeInvitation(user.id, id);
  }
}
