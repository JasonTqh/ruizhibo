import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { TrainingModule } from "../training/training.module";
import { OnboardingService } from "./onboarding.service";
import {
  OnboardingAdminController,
  TeacherRegistrationController,
} from "./onboarding.controller";
@Module({
  imports: [AuthModule, TrainingModule],
  controllers: [OnboardingAdminController, TeacherRegistrationController],
  providers: [OnboardingService],
})
export class OnboardingModule {}
