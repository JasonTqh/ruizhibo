import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { PickupModule } from "../pickup/pickup.module";
import { WorkflowFollowUpController } from "./workflow-follow-up.controller";
import { StudentWorkflowService } from "./student-workflow.service";

@Module({
  imports: [AuditModule, AuthModule, PickupModule],
  controllers: [WorkflowFollowUpController],
  providers: [StudentWorkflowService],
  exports: [StudentWorkflowService],
})
export class WorkflowModule {}
