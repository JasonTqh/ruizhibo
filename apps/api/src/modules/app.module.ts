import { OnboardingModule } from "./onboarding/onboarding.module";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AdminModule } from "./admin/admin.module";
import { AuditModule } from "./audit/audit.module";
import { AuthModule } from "./auth/auth.module";
import { CareModule } from "./care/care.module";
import { DailyReportModule } from "./daily-report/daily-report.module";
import { FilesModule } from "./files/files.module";
import { HealthModule } from "./health/health.module";
import { ParentModule } from "./parent/parent.module";
import { PickupModule } from "./pickup/pickup.module";
import { PrismaModule } from "./prisma/prisma.module";
import { TeacherModule } from "./teacher/teacher.module";
import { TrainingModule } from "./training/training.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env.local", ".env"],
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    CareModule,
    DailyReportModule,
    AdminModule,
    OnboardingModule,
    TeacherModule,
    TrainingModule,
    ParentModule,
    PickupModule,
    FilesModule,
    HealthModule,
  ],
})
export class AppModule {}
