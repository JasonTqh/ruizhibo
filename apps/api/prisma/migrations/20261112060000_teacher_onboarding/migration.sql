BEGIN;
-- Capture only teachers present at migration time; future accounts default to denied.
LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE;

-- CreateEnum
CREATE TYPE "TeacherOnboardingStage" AS ENUM ('training', 'qualified', 'on_duty', 'suspended', 'withdrawn');

-- CreateEnum
CREATE TYPE "TrainingScope" AS ENUM ('central', 'campus');

-- AlterEnum
ALTER TYPE "TeacherEmploymentStatus" ADD VALUE 'prehire';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "legacyTeacherAccess" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TrainingAssignment" ADD COLUMN     "scope" "TrainingScope" NOT NULL DEFAULT 'campus',
ALTER COLUMN "campusId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "TrainingSafetyCredential" ADD COLUMN     "scope" "TrainingScope" NOT NULL DEFAULT 'campus',
ALTER COLUMN "campusId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "TrainingSafetyRecord" ADD COLUMN     "scope" "TrainingScope" NOT NULL DEFAULT 'campus',
ALTER COLUMN "campusId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "TeacherInvitation" (
    "id" TEXT NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "sourceCampusId" TEXT,
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "maxUses" INTEGER NOT NULL,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherInvitationUse" (
    "id" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherInvitationUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherOnboarding" (
    "teacherId" TEXT NOT NULL,
    "stage" "TeacherOnboardingStage" NOT NULL DEFAULT 'training',
    "source" TEXT NOT NULL,
    "qualifiedAssignmentId" TEXT,
    "qualifiedAt" TIMESTAMP(3),
    "onDutyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherOnboarding_pkey" PRIMARY KEY ("teacherId")
);

-- CreateTable
CREATE TABLE "TeacherPlacement" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "classIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "TeacherPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherInvitation_tokenDigest_key" ON "TeacherInvitation"("tokenDigest");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherInvitationUse_teacherId_key" ON "TeacherInvitationUse"("teacherId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherInvitationUse_invitationId_teacherId_key" ON "TeacherInvitationUse"("invitationId", "teacherId");

-- CreateIndex
CREATE INDEX "TeacherOnboarding_stage_createdAt_idx" ON "TeacherOnboarding"("stage", "createdAt");

-- CreateIndex
CREATE INDEX "TeacherPlacement_campusId_endedAt_idx" ON "TeacherPlacement"("campusId", "endedAt");

-- AddForeignKey
ALTER TABLE "TeacherInvitation" ADD CONSTRAINT "TeacherInvitation_sourceCampusId_fkey" FOREIGN KEY ("sourceCampusId") REFERENCES "Campus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherInvitation" ADD CONSTRAINT "TeacherInvitation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherInvitationUse" ADD CONSTRAINT "TeacherInvitationUse_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "TeacherInvitation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherInvitationUse" ADD CONSTRAINT "TeacherInvitationUse_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherOnboarding" ADD CONSTRAINT "TeacherOnboarding_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherOnboarding" ADD CONSTRAINT "TeacherOnboarding_qualifiedAssignmentId_fkey" FOREIGN KEY ("qualifiedAssignmentId") REFERENCES "TrainingAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherPlacement" ADD CONSTRAINT "TeacherPlacement_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherPlacement" ADD CONSTRAINT "TeacherPlacement_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherPlacement" ADD CONSTRAINT "TeacherPlacement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Explicit historical cohort. Does not change identity, employment, training or class data.
UPDATE "User" SET "legacyTeacherAccess" = true WHERE "role" = 'teacher';

CREATE UNIQUE INDEX "TeacherPlacement_one_current_teacher" ON "TeacherPlacement" ("teacherId") WHERE "endedAt" IS NULL;
ALTER TABLE "TeacherPlacement" ADD CONSTRAINT "TeacherPlacement_dates_check" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt");
ALTER TABLE "TeacherInvitation" ADD CONSTRAINT "TeacherInvitation_usage_check" CHECK ("maxUses" > 0 AND "usedCount" >= 0 AND "usedCount" <= "maxUses");
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_scope_campus_check" CHECK (("scope" = 'central' AND "campusId" IS NULL) OR ("scope" = 'campus' AND "campusId" IS NOT NULL));
ALTER TABLE "TrainingSafetyCredential" ADD CONSTRAINT "TrainingSafetyCredential_scope_campus_check" CHECK (("scope" = 'central' AND "campusId" IS NULL) OR ("scope" = 'campus' AND "campusId" IS NOT NULL));
ALTER TABLE "TrainingSafetyRecord" ADD CONSTRAINT "TrainingSafetyRecord_scope_campus_check" CHECK (("scope" = 'central' AND "campusId" IS NULL) OR ("scope" = 'campus' AND "campusId" IS NOT NULL));
COMMIT;
