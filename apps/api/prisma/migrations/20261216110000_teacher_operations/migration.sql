ALTER TABLE "PickupRecord" ADD COLUMN "checkoutOperationId" TEXT;
CREATE UNIQUE INDEX "PickupRecord_checkoutOperationId_key" ON "PickupRecord"("checkoutOperationId");

CREATE TABLE "StudentWorkflowFollowUp" (
  "studentStepId" TEXT NOT NULL,
  "teacherId" TEXT,
  "teacherName" TEXT NOT NULL,
  "result" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentWorkflowFollowUp_pkey" PRIMARY KEY ("studentStepId"),
  CONSTRAINT "StudentWorkflowFollowUp_studentStepId_fkey" FOREIGN KEY ("studentStepId") REFERENCES "StudentWorkflowStep"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "StudentWorkflowFollowUp_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
