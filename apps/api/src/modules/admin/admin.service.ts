import { normalizeTeacherPositions } from "./teacher-positions";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  AttendanceType,
  GrowthRecordType,
  HomeworkStatus,
  LessonPlanStatus,
  Prisma,
  ResearchActivityType,
  ResearchActivityStatus,
  StudentStatus,
  TeacherEmploymentStatus,
  UserRole,
  UserStatus,
} from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import { StudentWorkflowService } from "../workflow/student-workflow.service";
import { TrainingAssignmentService } from "../training/training-assignment.service";
import { BindGuardianDto } from "./dto/bind-guardian.dto";
import { CreateCampusDto } from "./dto/create-campus.dto";
import { CreateClassDto } from "./dto/create-class.dto";
import { CreateParentDto } from "./dto/create-parent.dto";
import { CreateStudentDto } from "./dto/create-student.dto";
import { CreateTeacherDto } from "./dto/create-teacher.dto";
import { CreateWorkflowTemplateDto } from "./dto/create-workflow-template.dto";
import { UpdateClassDto } from "./dto/update-class.dto";
import { UpdateCampusDto } from "./dto/update-campus.dto";
import { UpdateStudentDto } from "./dto/update-student.dto";
import { UpdateTeacherDto } from "./dto/update-teacher.dto";
import { UpdateWorkflowTemplateDto } from "./dto/update-workflow-template.dto";
import { UpdateGuardianDto } from "./dto/update-guardian.dto";
import { BusinessQueryDto } from "./dto/business-query.dto";

const userSummarySelect = {
  id: true,
  role: true,
  name: true,
  phone: true,
  status: true,
  employmentStatus: true,
  teacherPosition: true,
  teacherPositions: true,
  managedCampuses: { select: { id: true, name: true } },
  phoneIssue: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

type CampusReferenceCounts = {
  classes: number;
  researchActivities: number;
  pickupRecords: number;
  trainingPermissionGrants: number;
  trainingAssignments: number;
  trainingSafetyCredentials: number;
  trainingSafetyRecords: number;
  trainingFeatureFlags: number;
  trainingAuditRecords: number;
};

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly studentWorkflow: StudentWorkflowService,
    private readonly trainingAssignments: TrainingAssignmentService,
  ) {}

  async listCampuses() {
    const campuses = await this.prisma.campus.findMany({
      orderBy: { name: "asc" },
      select: this.campusSelect(),
    });
    return { data: campuses };
  }

  async createCampus(actorId: string, dto: CreateCampusDto) {
    const name = dto.name.trim();
    try {
      const campus = await this.prisma.$transaction(async (tx) => {
        await this.assertCampusNameAvailable(tx, name);
        return tx.campus.create({
          data: {
            name,
            address: this.normalizeOptionalText(dto.address) ?? null,
            phone: this.normalizeOptionalText(dto.phone) ?? null,
          },
          select: this.campusSelect(),
        });
      });

      await this.audit.log({
        userId: actorId,
        action: "admin.campus.create",
        targetType: "Campus",
        targetId: campus.id,
        detail: {
          name: campus.name,
          address: campus.address,
          phone: campus.phone,
        },
      });

      return { data: campus };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw this.campusNameConflict(name);
      }
      throw error;
    }
  }

  async updateCampus(actorId: string, id: string, dto: UpdateCampusDto) {
    const before = await this.prisma.campus.findUnique({
      where: { id },
      select: this.campusRecordSelect(),
    });
    if (!before) {
      throw new NotFoundException("校区不存在");
    }

    const name = dto.name?.trim();
    try {
      const campus = await this.prisma.$transaction(async (tx) => {
        if (name !== undefined) {
          await this.assertCampusNameAvailable(tx, name, id);
        }

        const data: Prisma.CampusUpdateInput = {};
        if (name !== undefined) data.name = name;
        if (dto.address !== undefined) {
          data.address = this.normalizeOptionalText(dto.address);
        }
        if (dto.phone !== undefined) {
          data.phone = this.normalizeOptionalText(dto.phone);
        }

        return tx.campus.update({
          where: { id },
          data,
          select: this.campusSelect(),
        });
      });

      await this.audit.log({
        userId: actorId,
        action: "admin.campus.update",
        targetType: "Campus",
        targetId: campus.id,
        detail: {
          before: {
            name: before.name,
            address: before.address,
            phone: before.phone,
          },
          after: {
            name: campus.name,
            address: campus.address,
            phone: campus.phone,
          },
        },
      });

      return { data: campus };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw this.campusNameConflict(name ?? before.name);
      }
      if (this.isRecordNotFoundError(error)) {
        throw new NotFoundException("校区不存在");
      }
      throw error;
    }
  }

  async campusReferences(id: string) {
    await this.assertCampusExists(id);
    return { data: await this.countCampusReferences(id) };
  }

  async deleteCampus(actorId: string, id: string) {
    const campus = await this.prisma.campus.findUnique({
      where: { id },
      select: this.campusRecordSelect(),
    });
    if (!campus) {
      throw new NotFoundException("校区不存在");
    }

    const references = await this.countCampusReferences(id);
    if (this.referenceCountTotal(references) > 0) {
      throw this.campusReferenceConflict(references);
    }

    try {
      const deleted = await this.prisma.campus.delete({
        where: { id },
        select: this.campusRecordSelect(),
      });
      await this.audit.log({
        userId: actorId,
        action: "admin.campus.delete",
        targetType: "Campus",
        targetId: id,
        detail: { name: campus.name },
      });
      return { data: deleted };
    } catch (error) {
      if (this.isForeignKeyConstraintError(error)) {
        throw this.campusReferenceConflict(
          await this.countCampusReferences(id),
        );
      }
      if (this.isRecordNotFoundError(error)) {
        throw new NotFoundException("校区不存在");
      }
      throw error;
    }
  }

  private async validateManagedCampuses(positions: string[], campusIds?: string[]) {
    if (!campusIds?.length) return;
    if (!positions.includes("supervisor")) throw new BadRequestException("仅校区主管可配置管理校区");
    const count = await this.prisma.campus.count({ where: { id: { in: campusIds } } });
    if (count !== campusIds.length) throw new BadRequestException("管理校区不存在，请刷新后重新选择");
  }

  async listTeachers() {
    const teachers = await this.prisma.user.findMany({
      where: { role: UserRole.teacher },
      orderBy: { createdAt: "desc" },
      select: userSummarySelect,
    });

    return { data: teachers };
  }

  async createTeacher(actorId: string, dto: CreateTeacherDto) {
    await this.assertPhoneAvailable(dto.phone, UserRole.teacher);
    const positions = normalizeTeacherPositions(dto.teacherPositions, dto.teacherPosition);
    await this.validateManagedCampuses(positions, dto.managedCampusIds);
    const assignTraining = dto.assignTraining !== false;
    if (assignTraining && dto.status === UserStatus.disabled) throw new BadRequestException("停用账号不能同时布置培训");

    const teacher = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          role: UserRole.teacher,
          name: dto.name,
          phone: dto.phone,
          status: dto.status ?? UserStatus.active,
          employmentStatus: TeacherEmploymentStatus.prehire,
          onboarding: { create: { source: "admin" } },
          managedCampuses: { connect: [] },
          teacherPosition: dto.teacherPosition ?? null,
          teacherPositions: normalizeTeacherPositions(
            dto.teacherPositions,
            dto.teacherPosition,
          ),
        },
        select: userSummarySelect,
      });
      if (assignTraining) {
        await this.trainingAssignments.createCentralOnboardingInTransaction(tx, created.id, actorId);
      }
      return created;
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.teacher.create",
      targetType: "User",
      targetId: teacher.id,
      detail: {
        phone: teacher.phone,
        assignTraining,
        campusId: dto.campusId ?? null,
        mentorId: dto.mentorId ?? null,
      },
    });

    return { data: teacher };
  }

  async updateTeacher(actorId: string, id: string, dto: UpdateTeacherDto) {
    await this.assertUserWithRoleExists(id, UserRole.teacher, "Teacher");

    const before = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: { status: true, employmentStatus: true, phone: true, teacherPositions: true, teacherPosition: true },
    });

    if (dto.phone) {
      await this.assertPhoneAvailable(dto.phone, UserRole.teacher, id);
    }

    if (
      dto.status === UserStatus.active &&
      !/^1\d{10}$/.test(dto.phone || before.phone || "")
    ) {
      throw new BadRequestException("请先补齐正确手机号，再启用教师账号");
    }
    const positionsChanged = dto.teacherPositions !== undefined || dto.teacherPosition !== undefined;
    const positions = normalizeTeacherPositions(
      positionsChanged ? dto.teacherPositions : before.teacherPositions,
      positionsChanged ? dto.teacherPosition : before.teacherPosition,
    );
    await this.validateManagedCampuses(positions, dto.managedCampusIds);
    const data: Prisma.UserUpdateInput = {};
    if (!positions.includes("supervisor")) data.managedCampuses = { set: [] };
    else if (dto.managedCampusIds !== undefined)
      data.managedCampuses = { set: dto.managedCampusIds.map((id) => ({ id })) };
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.phone) {
      data.phone = dto.phone;
      data.phoneIssue = null;
    }
    if (dto.teacherPositions !== undefined || dto.teacherPosition !== undefined)
      data.teacherPositions = normalizeTeacherPositions(
        dto.teacherPositions,
        dto.teacherPosition,
      );
    if (dto.teacherPositions !== undefined) data.teacherPosition = null;
    else if (dto.teacherPosition !== undefined)
      data.teacherPosition = dto.teacherPosition;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.employmentStatus !== undefined) {
      data.employmentStatus = dto.employmentStatus;
    }

    const teacher = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`training:${id}`}))`;
      const updated = await tx.user.update({ where: { id }, data, select: userSummarySelect });
      if (updated.status === "disabled" || updated.employmentStatus === "resigned") {
        await tx.teacherOnboarding.updateMany({ where: { teacherId: id, stage: { not: "withdrawn" } }, data: { stage: "suspended" } });
        if (await tx.teacherOnboarding.count({ where: { teacherId: id } })) {
          await tx.teacherPlacement.updateMany({ where: { teacherId: id, endedAt: null }, data: { endedAt: new Date() } });
          await tx.class.updateMany({ where: { teacherId: id }, data: { teacherId: null } });
          await tx.user.update({ where: { id }, data: { managedCampuses: { set: [] } } });
        }
      }
      return updated;
    });

    await this.trainingAssignments.handleTeacherAccountChange({
      actorId,
      teacherId: id,
      previousStatus: before.status,
      nextStatus: teacher.status,
      previousEmploymentStatus: before.employmentStatus,
      nextEmploymentStatus: teacher.employmentStatus,
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.teacher.update",
      targetType: "User",
      targetId: teacher.id,
      detail: dto as Prisma.InputJsonValue,
    });

    return { data: teacher };
  }

  async teacherReferences(id: string) {
    await this.assertUserWithRoleExists(id, UserRole.teacher, "Teacher");
    const [
      classes,
      attendance,
      workflowSessions,
      workflowChecks,
      homeworkAssignments,
      teachingRecords,
      lessonPlans,
      organizedResearchActivities,
      researchParticipations,
      growthRecords,
      sentMessages,
      notices,
      conversations,
      pickupRecords,
      careRecords,
      dailyReportNotes,
      trainingAssignments,
      mentoredTrainingAssignments,
      trainingPracticalChecks,
      trainingSafetyActions,
      trainingPermissionGrants,
      onboardingInvitations,
      onboardingPlacements,
      onboardingInvitationUses,
    ] = await Promise.all([
      this.prisma.class.count({ where: { teacherId: id } }),
      this.prisma.attendanceEvent.count({ where: { teacherId: id } }),
      this.prisma.workflowSession.count({ where: { teacherId: id } }),
      this.prisma.workflowStep.count({ where: { teacherId: id } }),
      this.prisma.homeworkAssignment.count({ where: { teacherId: id } }),
      this.prisma.teachingRecord.count({ where: { teacherId: id } }),
      this.prisma.lessonPlan.count({ where: { teacherId: id } }),
      this.prisma.researchActivity.count({ where: { organizerId: id } }),
      this.prisma.researchParticipant.count({ where: { teacherId: id } }),
      this.prisma.growthRecord.count({ where: { teacherId: id } }),
      this.prisma.message.count({ where: { senderId: id } }),
      this.prisma.notice.count({ where: { teacherId: id } }),
      this.prisma.conversation.count({ where: { teacherId: id } }),
      this.prisma.pickupRecord.count({
        where: { OR: [{ teacherId: id }, { createdById: id }] },
      }),
      this.prisma.studentCareRecord.count({ where: { teacherId: id } }),
      this.prisma.studentDailyReportNote.count({ where: { teacherId: id } }),
      this.prisma.trainingAssignment.count({ where: { teacherId: id } }),
      this.prisma.trainingAssignment.count({ where: { mentorId: id } }),
      this.prisma.trainingPracticalCheck.count({ where: { reviewerId: id } }),
      this.prisma.trainingSafetyRecord.count({ where: { actorId: id } }),
      this.prisma.trainingPermissionGrant.count({ where: { userId: id } }),
      this.prisma.teacherInvitation.count({ where: { createdById: id } }),
      this.prisma.teacherPlacement.count({ where: { OR: [{ teacherId: id }, { createdById: id }] } }),
      this.prisma.teacherInvitationUse.count({ where: { teacherId: id } }),
    ]);
    return {
      data: {
        classes,
        attendance,
        workflowSessions,
        workflowChecks,
        homeworkAssignments,
        teachingRecords,
        lessonPlans,
        organizedResearchActivities,
        researchParticipations,
        growthRecords,
        sentMessages,
        notices,
        conversations,
        pickupRecords,
        careRecords,
        dailyReportNotes,
        trainingAssignments,
        mentoredTrainingAssignments,
        trainingPracticalChecks,
        trainingSafetyActions,
        trainingPermissionGrants,
        onboardingInvitations,
        onboardingPlacements,
        onboardingInvitationUses,
      },
    };
  }

  async deleteTeacher(actorId: string, id: string, force = false) {
    const current = await this.prisma.user.findFirst({
      where: { id, role: UserRole.teacher },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Teacher not found");
    const trainingHistoryCount = await this.prisma.trainingAssignment.count({
      where: {
        OR: [{ teacherId: id }, { mentorId: id }, { assignedById: id }],
      },
    });
    if (trainingHistoryCount > 0) {
      throw new ConflictException(
        "该老师已有培训学习或带教历史，必须永久保留；请停用账号，不能删除",
      );
    }
    if (force && current.status === UserStatus.active) {
      throw new BadRequestException("请先将老师设为停用，再清理引用并删除");
    }
    const deletedReferences = force
      ? (await this.teacherReferences(id)).data
      : undefined;
    if (force && deletedReferences && deletedReferences.pickupRecords > 0) {
      throw new ConflictException(
        "该老师已有安全接送责任记录，必须保留历史；请停用账号，不能强制删除",
      );
    }
    const teacher = await this.deleteWithRelationCheck(
      () =>
        this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`training:${id}`}))`;
          const retainedHistory = await Promise.all([
            tx.trainingAssignment.count({ where: { OR: [{ teacherId: id }, { mentorId: id }, { assignedById: id }] } }),
            tx.teacherInvitationUse.count({ where: { teacherId: id } }),
            tx.teacherInvitation.count({ where: { createdById: id } }),
            tx.teacherPlacement.count({ where: { OR: [{ teacherId: id }, { createdById: id }] } }),
          ]);
          const onboarding = await tx.teacherOnboarding.findUnique({ where: { teacherId: id } });
          if (retainedHistory.some(Boolean) || (onboarding && (onboarding.source !== "admin" || onboarding.qualifiedAt || onboarding.qualifiedAssignmentId || onboarding.onDutyAt))) {
            throw new ConflictException("该教师已有入职、培训或任职历史，必须保留；请停用账号，不能删除");
          }
          // An empty admin-created record with no training or placement is not a historical file.
          await tx.teacherOnboarding.deleteMany({ where: { teacherId: id } });
          if (force) {
            await tx.class.updateMany({
              where: { teacherId: id },
              data: { teacherId: null },
            });
            await tx.attendanceEvent.updateMany({
              where: { teacherId: id },
              data: { teacherId: null },
            });
            await tx.workflowStep.updateMany({
              where: { teacherId: id },
              data: { teacherId: null },
            });
            await tx.growthRecord.updateMany({
              where: { teacherId: id },
              data: { teacherId: null },
            });
            await tx.message.deleteMany({
              where: {
                OR: [{ senderId: id }, { conversation: { teacherId: id } }],
              },
            });
            await tx.conversation.deleteMany({ where: { teacherId: id } });
            await tx.noticeReceipt.deleteMany({
              where: { notice: { teacherId: id } },
            });
            await tx.notice.deleteMany({ where: { teacherId: id } });
            await tx.homeworkSubmission.deleteMany({
              where: { homework: { teacherId: id } },
            });
            await tx.homeworkAssignment.deleteMany({
              where: { teacherId: id },
            });
            await tx.workflowStep.deleteMany({
              where: { session: { teacherId: id } },
            });
            await tx.workflowSession.deleteMany({ where: { teacherId: id } });
            await tx.teachingRecord.deleteMany({ where: { teacherId: id } });
            await tx.lessonPlan.deleteMany({ where: { teacherId: id } });
            await tx.researchParticipant.deleteMany({
              where: {
                OR: [{ teacherId: id }, { activity: { organizerId: id } }],
              },
            });
            await tx.researchActivity.deleteMany({
              where: { organizerId: id },
            });
          }
          // 保留审计历史，但解除操作者外键，避免无业务引用的账号无法删除。
          await tx.auditLog.updateMany({
            where: { userId: id },
            data: { userId: null },
          });
          return tx.user.delete({ where: { id }, select: userSummarySelect });
        }),
      "该老师已有班级或业务记录，不能删除；可将状态改为停用",
    );
    await this.audit.log({
      userId: actorId,
      action: "admin.teacher.delete",
      targetType: "User",
      targetId: id,
      detail: { force, deletedReferences },
    });
    return { data: teacher };
  }

  async listParents() {
    const parents = await this.prisma.user.findMany({
      where: { role: UserRole.parent },
      orderBy: { createdAt: "desc" },
      select: {
        ...userSummarySelect,
        guardianships: {
          select: {
            id: true,
            relation: true,
            isPrimary: true,
            canReceiveNotice: true,
            canSubmitHomework: true,
            canViewGrowth: true,
            canPickup: true,
            status: true,
            remark: true,
            student: {
              select: {
                id: true,
                name: true,
                class: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    return { data: parents };
  }

  async createParent(actorId: string, dto: CreateParentDto) {
    await this.assertPhoneAvailable(dto.phone, UserRole.parent);
    const parent = await this.prisma.user.create({
      data: {
        role: UserRole.parent,
        name: dto.name,
        phone: dto.phone,
        status: dto.status ?? UserStatus.active,
      },
      select: userSummarySelect,
    });
    await this.audit.log({
      userId: actorId,
      action: "admin.parent.create",
      targetType: "User",
      targetId: parent.id,
      detail: { phone: parent.phone },
    });
    return { data: parent };
  }

  async updateParent(actorId: string, id: string, dto: UpdateTeacherDto) {
    await this.assertUserWithRoleExists(id, UserRole.parent, "Parent");
    if (dto.phone)
      await this.assertPhoneAvailable(dto.phone, UserRole.parent, id);
    const parent = await this.prisma.user.update({
      where: { id },
      data: { name: dto.name, phone: dto.phone, status: dto.status },
      select: userSummarySelect,
    });
    await this.audit.log({
      userId: actorId,
      action: "admin.parent.update",
      targetType: "User",
      targetId: id,
      detail: dto as Prisma.InputJsonValue,
    });
    return { data: parent };
  }

  async parentReferences(id: string) {
    await this.assertUserWithRoleExists(id, UserRole.parent, "Parent");
    const [guardianships, noticeReceipts, conversations, pickupRecords] =
      await Promise.all([
        this.prisma.studentGuardian.count({ where: { parentId: id } }),
        this.prisma.noticeReceipt.count({ where: { parentId: id } }),
        this.prisma.conversation.count({ where: { parentId: id } }),
        this.prisma.pickupRecord.count({
          where: { studentGuardian: { parentId: id } },
        }),
      ]);
    return {
      data: { guardianships, noticeReceipts, conversations, pickupRecords },
    };
  }

  async deleteParent(actorId: string, id: string, force = false) {
    const current = await this.prisma.user.findFirst({
      where: { id, role: UserRole.parent },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Parent not found");
    if (force && current.status === UserStatus.active) {
      throw new BadRequestException("请先将家长设为停用，再清理引用并删除");
    }
    if (force) {
      const references = (await this.parentReferences(id)).data;
      if (references.pickupRecords > 0) {
        throw new ConflictException(
          "该家长关联历史安全接送责任记录，必须保留历史；请停用账号，不能强制删除",
        );
      }
    }
    const parent = await this.deleteWithRelationCheck(
      () =>
        this.prisma.$transaction(async (tx) => {
          if (force) {
            await tx.message.deleteMany({
              where: { conversation: { parentId: id } },
            });
            await tx.conversation.deleteMany({ where: { parentId: id } });
            await tx.noticeReceipt.deleteMany({ where: { parentId: id } });
            await tx.studentGuardian.deleteMany({ where: { parentId: id } });
            await tx.auditLog.updateMany({
              where: { userId: id },
              data: { userId: null },
            });
          }
          return tx.user.delete({ where: { id }, select: userSummarySelect });
        }),
      "该家长已有学生绑定或业务记录，不能删除；可先停用后清理引用",
    );
    await this.audit.log({
      userId: actorId,
      action: "admin.parent.delete",
      targetType: "User",
      targetId: id,
      detail: { force },
    });
    return { data: parent };
  }

  async listClasses() {
    const classes = await this.prisma.class.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        campusId: true,
        name: true,
        teacherId: true,
        createdAt: true,
        updatedAt: true,
        campus: {
          select: {
            id: true,
            name: true,
          },
        },
        teacher: {
          select: userSummarySelect,
        },
        _count: {
          select: {
            students: true,
          },
        },
      },
    });

    return { data: classes };
  }

  async createClass(actorId: string, dto: CreateClassDto) {
    await this.assertCampusExists(dto.campusId);
    const teacherId = this.normalizeOptionalId(dto.teacherId);
    if (teacherId) {
      await this.assertUserWithRoleExists(
        teacherId,
        UserRole.teacher,
        "Teacher",
      );
    }

    const klass = await this.prisma.class.create({
      data: {
        campusId: dto.campusId,
        name: dto.name,
        teacherId,
      },
      select: this.classSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.class.create",
      targetType: "Class",
      targetId: klass.id,
      detail: { teacherId: klass.teacherId },
    });

    return { data: klass };
  }

  async updateClass(actorId: string, id: string, dto: UpdateClassDto) {
    await this.assertClassExists(id);

    const data: Prisma.ClassUncheckedUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.campusId !== undefined) {
      await this.assertCampusExists(dto.campusId);
      data.campusId = dto.campusId;
    }
    if (dto.teacherId !== undefined) {
      const teacherId = this.normalizeOptionalId(dto.teacherId);
      if (teacherId) {
        await this.assertUserWithRoleExists(
          teacherId,
          UserRole.teacher,
          "Teacher",
        );
      }
      data.teacherId = teacherId;
    }

    const klass = await this.prisma.class.update({
      where: { id },
      data,
      select: this.classSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.class.update",
      targetType: "Class",
      targetId: klass.id,
      detail: dto as Prisma.InputJsonValue,
    });

    return { data: klass };
  }

  async classReferences(id: string) {
    await this.assertClassExists(id);
    const [
      direct,
      guardians,
      attendance,
      submissions,
      growthRecords,
      conversations,
      noticeReceipts,
      authorizedPickupPeople,
      pickupRecords,
      dailyReportNotes,
    ] = await Promise.all([
      this.prisma.class.findUniqueOrThrow({
        where: { id },
        select: {
          _count: {
            select: {
              students: true,
              workflowSessions: true,
              homeworkAssignments: true,
              teachingRecords: true,
              lessonPlans: true,
              notices: true,
              pickupRecords: true,
            },
          },
        },
      }),
      this.prisma.studentGuardian.count({
        where: { student: { classId: id } },
      }),
      this.prisma.attendanceEvent.count({
        where: { student: { classId: id } },
      }),
      this.prisma.homeworkSubmission.count({
        where: { student: { classId: id } },
      }),
      this.prisma.growthRecord.count({ where: { student: { classId: id } } }),
      this.prisma.conversation.count({ where: { student: { classId: id } } }),
      this.prisma.noticeReceipt.count({ where: { student: { classId: id } } }),
      this.prisma.authorizedPickupPerson.count({
        where: { student: { classId: id } },
      }),
      this.prisma.pickupRecord.count({ where: { classId: id } }),
      this.prisma.studentDailyReportNote.count({
        where: { student: { classId: id } },
      }),
    ]);
    return {
      data: {
        ...direct._count,
        studentGuardians: guardians,
        studentAttendance: attendance,
        studentSubmissions: submissions,
        studentGrowthRecords: growthRecords,
        studentConversations: conversations,
        studentNoticeReceipts: noticeReceipts,
        studentAuthorizedPickupPeople: authorizedPickupPeople,
        studentPickupRecords: pickupRecords,
        studentDailyReportNotes: dailyReportNotes,
      },
    };
  }

  async deleteClass(actorId: string, id: string, force = false) {
    await this.assertClassExists(id);
    if (force) {
      const references = (await this.classReferences(id)).data;
      if (
        references.pickupRecords > 0 ||
        references.studentPickupRecords > 0 ||
        references.studentDailyReportNotes > 0
      ) {
        throw new ConflictException(
          "该班级关联必须保留的历史接送或日报寄语，不能强制删除",
        );
      }
    }
    const klass = await this.deleteWithRelationCheck(
      () =>
        this.prisma.$transaction(async (tx) => {
          if (force) {
            await tx.message.deleteMany({
              where: { conversation: { student: { classId: id } } },
            });
            await tx.workflowStep.deleteMany({
              where: { session: { classId: id } },
            });
            await tx.noticeReceipt.deleteMany({
              where: {
                OR: [{ notice: { classId: id } }, { student: { classId: id } }],
              },
            });
            await tx.homeworkSubmission.deleteMany({
              where: {
                OR: [
                  { homework: { classId: id } },
                  { student: { classId: id } },
                ],
              },
            });
            await tx.authorizedPickupPerson.deleteMany({
              where: { student: { classId: id } },
            });
            await tx.studentGuardian.deleteMany({
              where: { student: { classId: id } },
            });
            await tx.attendanceEvent.deleteMany({
              where: { student: { classId: id } },
            });
            await tx.growthRecord.deleteMany({
              where: { student: { classId: id } },
            });
            await tx.conversation.deleteMany({
              where: { student: { classId: id } },
            });
            await tx.workflowSession.deleteMany({ where: { classId: id } });
            await tx.homeworkAssignment.deleteMany({ where: { classId: id } });
            await tx.teachingRecord.deleteMany({ where: { classId: id } });
            await tx.lessonPlan.deleteMany({ where: { classId: id } });
            await tx.notice.deleteMany({ where: { classId: id } });
            await tx.student.deleteMany({ where: { classId: id } });
          }
          return tx.class.delete({ where: { id }, select: this.classSelect() });
        }),
      "该班级已有学生或业务记录，不能删除",
    );
    await this.audit.log({
      userId: actorId,
      action: "admin.class.delete",
      targetType: "Class",
      targetId: id,
      detail: { force },
    });
    return { data: klass };
  }

  async listStudents() {
    const students = await this.prisma.student.findMany({
      orderBy: { createdAt: "desc" },
      select: this.studentSelect(),
    });

    return { data: students };
  }

  async createStudent(actorId: string, dto: CreateStudentDto) {
    await this.assertClassExists(dto.classId);

    const student = await this.prisma.student.create({
      data: {
        classId: dto.classId,
        name: dto.name,
        gender: dto.gender ?? null,
        birthday: dto.birthday ? new Date(dto.birthday) : null,
        status: dto.status ?? StudentStatus.active,
      },
      select: this.studentSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.student.create",
      targetType: "Student",
      targetId: student.id,
      detail: { classId: student.classId },
    });

    return { data: student };
  }

  async updateStudent(actorId: string, id: string, dto: UpdateStudentDto) {
    await this.assertStudentExists(id);

    const data: Prisma.StudentUncheckedUpdateInput = {};
    if (dto.classId !== undefined) {
      await this.assertClassExists(dto.classId);
      data.classId = dto.classId;
    }
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.birthday !== undefined) {
      data.birthday = dto.birthday ? new Date(dto.birthday) : null;
    }
    if (dto.status !== undefined) data.status = dto.status;

    const student = await this.prisma.student.update({
      where: { id },
      data,
      select: this.studentSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.student.update",
      targetType: "Student",
      targetId: student.id,
      detail: dto as Prisma.InputJsonValue,
    });

    return { data: student };
  }

  async studentReferences(id: string) {
    await this.assertStudentExists(id);
    const counts = await this.prisma.student.findUniqueOrThrow({
      where: { id },
      select: {
        _count: {
          select: {
            guardians: true,
            attendance: true,
            submissions: true,
            growthRecords: true,
            conversations: true,
            noticeReceipts: true,
            authorizedPickupPeople: true,
            pickupRecords: true,
            careRecords: true,
            dailyReportNotes: true,
          },
        },
      },
    });
    return { data: counts._count };
  }

  async deleteStudent(actorId: string, id: string, force = false) {
    const current = await this.prisma.student.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Student not found");
    if (force && current.status === StudentStatus.active) {
      throw new BadRequestException(
        "请先将学生状态设为停用或结业，再清理引用并删除",
      );
    }
    if (force) {
      const references = (await this.studentReferences(id)).data;
      if (
        references.pickupRecords > 0 ||
        references.careRecords > 0 ||
        references.dailyReportNotes > 0
      ) {
        throw new ConflictException(
          "该学生已有历史接送、生活照护或日报寄语，必须保留历史；请停用或结业，不能强制删除",
        );
      }
    }
    const student = await this.deleteWithRelationCheck(
      () =>
        this.prisma.$transaction(async (tx) => {
          if (force) {
            await tx.message.deleteMany({
              where: { conversation: { studentId: id } },
            });
            await tx.noticeReceipt.deleteMany({ where: { studentId: id } });
            await tx.homeworkSubmission.deleteMany({
              where: { studentId: id },
            });
            await tx.authorizedPickupPerson.deleteMany({
              where: { studentId: id },
            });
            await tx.studentGuardian.deleteMany({ where: { studentId: id } });
            await tx.attendanceEvent.deleteMany({ where: { studentId: id } });
            await tx.growthRecord.deleteMany({ where: { studentId: id } });
            await tx.conversation.deleteMany({ where: { studentId: id } });
          }
          return tx.student.delete({
            where: { id },
            select: this.studentSelect(),
          });
        }),
      "该学生已有家长绑定或业务记录，不能删除；可将状态改为停用",
    );
    await this.audit.log({
      userId: actorId,
      action: "admin.student.delete",
      targetType: "Student",
      targetId: id,
      detail: { force },
    });
    return { data: student };
  }

  async bindGuardian(actorId: string, studentId: string, dto: BindGuardianDto) {
    await this.assertStudentExists(studentId);

    const parent = await this.resolveGuardianParent(dto);

    try {
      const guardian = await this.prisma.$transaction(async (tx) => {
        if (dto.isPrimary && (dto.status ?? "active") === "active") {
          await tx.studentGuardian.updateMany({
            where: { studentId, status: "active" },
            data: { isPrimary: false },
          });
        }
        return tx.studentGuardian.upsert({
          where: { studentId_parentId: { studentId, parentId: parent.id } },
          create: {
            studentId,
            parentId: parent.id,
            relation: dto.relation,
            isPrimary:
              (dto.status ?? "active") === "active"
                ? (dto.isPrimary ?? false)
                : false,
            canReceiveNotice: dto.canReceiveNotice ?? true,
            canSubmitHomework: dto.canSubmitHomework ?? true,
            canViewGrowth: dto.canViewGrowth ?? true,
            canPickup: dto.canPickup ?? false,
            status: dto.status ?? "active",
            remark: dto.remark,
          },
          update: {
            relation: dto.relation,
            isPrimary:
              (dto.status ?? "active") === "active"
                ? (dto.isPrimary ?? false)
                : false,
            canReceiveNotice: dto.canReceiveNotice ?? true,
            canSubmitHomework: dto.canSubmitHomework ?? true,
            canViewGrowth: dto.canViewGrowth ?? true,
            canPickup: dto.canPickup ?? false,
            status: dto.status ?? "active",
            remark: dto.remark,
          },
          select: this.guardianSelect(),
        });
      });

      await this.audit.log({
        userId: actorId,
        action: "admin.guardian.bind",
        targetType: "StudentGuardian",
        targetId: guardian.id,
        detail: {
          studentId,
          parentId: guardian.parentId,
        },
      });

      return { data: guardian };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          "Guardian is already bound to this student",
        );
      }
      throw error;
    }
  }

  async unbindGuardian(actorId: string, studentId: string, guardianId: string) {
    const guardian = await this.prisma.studentGuardian.findFirst({
      where: {
        id: guardianId,
        studentId,
      },
      select: {
        id: true,
      },
    });

    if (!guardian) {
      throw new NotFoundException("Guardian binding not found");
    }

    const deleted = await this.prisma.studentGuardian.update({
      where: { id: guardianId },
      data: { status: "unlinked", isPrimary: false },
      select: this.guardianSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.guardian.unbind",
      targetType: "StudentGuardian",
      targetId: deleted.id,
      detail: {
        studentId,
        parentId: deleted.parentId,
      },
    });

    return { data: deleted };
  }

  async updateGuardian(
    actorId: string,
    studentId: string,
    guardianId: string,
    dto: UpdateGuardianDto,
  ) {
    const existing = await this.prisma.studentGuardian.findFirst({
      where: { id: guardianId, studentId },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException("Guardian binding not found");
    const guardian = await this.prisma.$transaction(async (tx) => {
      const nextStatus = dto.status ?? existing.status;
      if (dto.isPrimary && nextStatus === "active") {
        await tx.studentGuardian.updateMany({
          where: { studentId, id: { not: guardianId }, status: "active" },
          data: { isPrimary: false },
        });
      }
      return tx.studentGuardian.update({
        where: { id: guardianId },
        data: {
          relation: dto.relation,
          isPrimary: nextStatus === "active" ? dto.isPrimary : false,
          canReceiveNotice: dto.canReceiveNotice,
          canSubmitHomework: dto.canSubmitHomework,
          canViewGrowth: dto.canViewGrowth,
          canPickup: dto.canPickup,
          status: dto.status,
          remark: dto.remark,
        },
        select: this.guardianSelect(),
      });
    });
    await this.audit.log({
      userId: actorId,
      action: "admin.guardian.update",
      targetType: "StudentGuardian",
      targetId: guardianId,
      detail: dto as Prisma.InputJsonValue,
    });
    return { data: guardian };
  }

  async listWorkflowTemplates() {
    const templates = await this.prisma.workflowTemplate.findMany({
      orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
      select: this.workflowTemplateSelect(),
    });

    return { data: templates };
  }

  async createWorkflowTemplate(
    actorId: string,
    dto: CreateWorkflowTemplateDto,
  ) {
    this.assertUniqueStepKeys(dto.steps);

    const template = await this.prisma.workflowTemplate.create({
      data: {
        name: dto.name,
        version: dto.version ?? 1,
        isActive: dto.isActive ?? true,
        steps: {
          create: dto.steps.map((step) => ({
            stepKey: step.stepKey,
            name: step.name,
            timeRange: step.timeRange,
            sortOrder: step.sortOrder,
            requirePhoto: step.requirePhoto ?? false,
          })),
        },
      },
      select: this.workflowTemplateSelect(),
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.workflowTemplate.create",
      targetType: "WorkflowTemplate",
      targetId: template.id,
      detail: {
        stepCount: template.steps.length,
      },
    });

    return { data: template };
  }

  async updateWorkflowTemplate(
    actorId: string,
    id: string,
    dto: UpdateWorkflowTemplateDto,
  ) {
    await this.assertWorkflowTemplateExists(id);
    if (dto.steps) {
      this.assertUniqueStepKeys(dto.steps);
    }

    const template = await this.prisma.$transaction(async (tx) => {
      if (dto.steps) {
        await tx.workflowTemplateStep.deleteMany({
          where: { templateId: id },
        });
      }

      return tx.workflowTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          version: dto.version,
          isActive: dto.isActive,
          steps: dto.steps
            ? {
                create: dto.steps.map((step) => ({
                  stepKey: step.stepKey,
                  name: step.name,
                  timeRange: step.timeRange,
                  sortOrder: step.sortOrder,
                  requirePhoto: step.requirePhoto ?? false,
                })),
              }
            : undefined,
        },
        select: this.workflowTemplateSelect(),
      });
    });

    await this.audit.log({
      userId: actorId,
      action: "admin.workflowTemplate.update",
      targetType: "WorkflowTemplate",
      targetId: template.id,
      detail: {
        name: dto.name,
        version: dto.version,
        isActive: dto.isActive,
        stepCount: dto.steps?.length,
      },
    });

    return { data: template };
  }

  async workflowTemplateReferences(id: string) {
    await this.assertWorkflowTemplateExists(id);
    const sessions = await this.prisma.workflowSession.findMany({
      where: { templateId: id },
      orderBy: { date: "desc" },
      select: {
        id: true,
        date: true,
        status: true,
        class: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
        _count: { select: { steps: true } },
      },
    });
    return { data: sessions };
  }

  async deleteWorkflowTemplate(actorId: string, id: string, force = false) {
    const current = await this.prisma.workflowTemplate.findUnique({
      where: { id },
      select: {
        id: true,
        isActive: true,
        _count: { select: { sessions: true } },
      },
    });
    if (!current) throw new NotFoundException("Workflow template not found");
    if (force && current.isActive) {
      throw new BadRequestException("请先将模板设为停用，再清理引用并删除");
    }
    const referenceCount = current._count.sessions;
    const template = await this.deleteWithRelationCheck(
      () =>
        this.prisma.$transaction(async (tx) => {
          if (force && referenceCount > 0) {
            await tx.workflowStep.deleteMany({
              where: { session: { templateId: id } },
            });
            await tx.workflowSession.deleteMany({ where: { templateId: id } });
          }
          await tx.workflowTemplateStep.deleteMany({
            where: { templateId: id },
          });
          return tx.workflowTemplate.delete({
            where: { id },
            select: this.workflowTemplateSelect(),
          });
        }),
      "该流程模板已被一日流程使用，不能删除；可将模板设为停用",
    );
    await this.audit.log({
      userId: actorId,
      action: "admin.workflowTemplate.delete",
      targetType: "WorkflowTemplate",
      targetId: id,
      detail: { force, deletedSessionCount: force ? referenceCount : 0 },
    });
    return { data: template };
  }

  async listHomework(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const status = this.optionalEnum(query.status, HomeworkStatus, "status");
    const where: Prisma.HomeworkAssignmentWhereInput = {
      classId: query.classId,
      teacherId: query.teacherId,
      createdAt: this.dateRange(query),
      submissions:
        query.studentId || status
          ? { some: { studentId: query.studentId, status } }
          : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.homeworkAssignment.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          class: { select: { id: true, name: true } },
          teacher: { select: { id: true, name: true } },
          submissions: {
            orderBy: { submittedAt: "desc" },
            select: {
              id: true,
              status: true,
              submittedAt: true,
              reviewedAt: true,
              remark: true,
              student: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.homeworkAssignment.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async listTeachingRecords(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const where: Prisma.TeachingRecordWhereInput = {
      classId: query.classId,
      teacherId: query.teacherId,
      date: this.dateRange(query),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.teachingRecord.findMany({
        where,
        orderBy: { date: "desc" },
        skip,
        take,
        include: {
          class: { select: { id: true, name: true } },
          teacher: { select: { id: true, name: true } },
        },
      }),
      this.prisma.teachingRecord.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async listGrowthRecords(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const type = this.optionalEnum(query.type, GrowthRecordType, "type");
    const where: Prisma.GrowthRecordWhereInput = {
      studentId: query.studentId,
      teacherId: query.teacherId,
      type,
      happenedAt: this.dateRange(query),
      student: query.classId ? { classId: query.classId } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.growthRecord.findMany({
        where,
        orderBy: { happenedAt: "desc" },
        skip,
        take,
        include: {
          student: {
            select: {
              id: true,
              name: true,
              class: { select: { id: true, name: true } },
            },
          },
          teacher: { select: { id: true, name: true } },
        },
      }),
      this.prisma.growthRecord.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async listAttendance(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const type = this.optionalEnum(query.type, AttendanceType, "type");
    const where: Prisma.AttendanceEventWhereInput = {
      studentId: query.studentId,
      teacherId: query.teacherId,
      type,
      happenedAt: this.dateRange(query),
      student: query.classId ? { classId: query.classId } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.attendanceEvent.findMany({
        where,
        orderBy: { happenedAt: "desc" },
        skip,
        take,
        include: {
          student: {
            select: {
              id: true,
              name: true,
              class: { select: { id: true, name: true } },
            },
          },
          teacher: { select: { id: true, name: true } },
        },
      }),
      this.prisma.attendanceEvent.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async listWorkflowSessions(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const where: Prisma.WorkflowSessionWhereInput = {
      classId: query.classId,
      teacherId: query.teacherId,
      status: query.status,
      date: this.dateRange(query),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.workflowSession.findMany({
        where,
        orderBy: { date: "desc" },
        skip,
        take,
        include: {
          class: { select: { id: true, name: true } },
          teacher: { select: { id: true, name: true } },
          template: { select: { id: true, name: true, version: true } },
          steps: { orderBy: { sortOrder: "asc" } },
        },
      }),
      this.prisma.workflowSession.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  listStudentWorkflows(query: BusinessQueryDto) {
    return this.studentWorkflow.adminList(query);
  }

  async listLessonPlans(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const status = this.optionalEnum(query.status, LessonPlanStatus, "status");
    const where: Prisma.LessonPlanWhereInput = {
      classId: query.classId,
      teacherId: query.teacherId,
      status,
      lessonDate: this.dateRange(query),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.lessonPlan.findMany({
        where,
        orderBy: { lessonDate: "desc" },
        skip,
        take,
        include: {
          class: { select: { id: true, name: true } },
          teacher: { select: { id: true, name: true } },
        },
      }),
      this.prisma.lessonPlan.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async updateLessonPlanStatus(
    actorId: string,
    id: string,
    status: LessonPlanStatus,
  ) {
    const current = await this.prisma.lessonPlan.findUnique({
      where: { id },
      select: { id: true, status: true, publishedAt: true },
    });
    if (!current) throw new NotFoundException("Lesson plan not found");
    const lessonPlan = await this.prisma.lessonPlan.update({
      where: { id },
      data: { status, ...(status === LessonPlanStatus.published && !current.publishedAt ? { publishedAt: new Date() } : {}) },
      include: {
        class: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
    });
    await this.audit.log({
      userId: actorId,
      action: "admin.lessonPlan.status.update",
      targetType: "LessonPlan",
      targetId: id,
      detail: { from: current.status, to: status },
    });
    return { data: lessonPlan };
  }

  async listResearchActivities(query: BusinessQueryDto) {
    const { skip, take, page, pageSize } = this.pagination(query);
    const status = this.optionalEnum(
      query.status,
      ResearchActivityStatus,
      "status",
    );
    const type = this.optionalEnum(query.type, ResearchActivityType, "type");
    const where: Prisma.ResearchActivityWhereInput = {
      organizerId: query.teacherId,
      status,
      type,
      startAt: this.dateRange(query),
      participants: query.studentId
        ? { some: { teacherId: query.studentId } }
        : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.researchActivity.findMany({
        where,
        orderBy: { startAt: "desc" },
        skip,
        take,
        include: {
          campus: { select: { id: true, name: true } },
          organizer: { select: { id: true, name: true } },
          participants: {
            include: { teacher: { select: { id: true, name: true } } },
          },
        },
      }),
      this.prisma.researchActivity.count({ where }),
    ]);
    return this.paginated(items, total, page, pageSize);
  }

  async updateResearchActivityStatus(
    actorId: string,
    id: string,
    status: ResearchActivityStatus,
  ) {
    const current = await this.prisma.researchActivity.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Research activity not found");
    const activity = await this.prisma.researchActivity.update({
      where: { id },
      data: { status },
      include: {
        campus: { select: { id: true, name: true } },
        organizer: { select: { id: true, name: true } },
        participants: {
          include: { teacher: { select: { id: true, name: true } } },
        },
      },
    });
    await this.audit.log({
      userId: actorId,
      action: "admin.researchActivity.status.update",
      targetType: "ResearchActivity",
      targetId: id,
      detail: { from: current.status, to: status },
    });
    return { data: activity };
  }

  async auditLogs() {
    const logs = await this.audit.listRecent();
    return { data: logs };
  }

  private pagination(query: BusinessQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    return {
      page,
      pageSize,
      skip: (page - 1) * pageSize,
      take: pageSize,
    };
  }

  private paginated<T>(
    items: T[],
    total: number,
    page: number,
    pageSize: number,
  ) {
    return { data: { items, total, page, pageSize } };
  }

  private dateRange(query: BusinessQueryDto) {
    if (!query.from && !query.to) return undefined;
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (to && query.to?.length === 10) {
      to.setUTCHours(23, 59, 59, 999);
    }
    if (from && to && from > to) {
      throw new BadRequestException("from must be earlier than to");
    }
    return { gte: from, lte: to };
  }

  private optionalEnum<T extends Record<string, string>>(
    value: string | undefined,
    values: T,
    label: string,
  ): T[keyof T] | undefined {
    if (!value) return undefined;
    if (!Object.values(values).includes(value)) {
      throw new BadRequestException(
        `${label} must be one of: ${Object.values(values).join(", ")}`,
      );
    }
    return value as T[keyof T];
  }

  private async deleteWithRelationCheck<T>(
    operation: () => Promise<T>,
    message: string,
  ) {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        throw new ConflictException(message);
      }
      throw error;
    }
  }

  private async resolveGuardianParent(dto: BindGuardianDto) {
    if (dto.parentId) {
      return this.assertUserWithRoleExists(
        dto.parentId,
        UserRole.parent,
        "Parent",
      );
    }

    if (!dto.parentPhone) {
      throw new BadRequestException("parentId or parentPhone is required");
    }

    const existing = await this.prisma.user.findUnique({
      where: { role_phone: { role: UserRole.parent, phone: dto.parentPhone } },
      select: userSummarySelect,
    });

    if (existing) {
      if (dto.parentName && dto.parentName !== existing.name) {
        return this.prisma.user.update({
          where: { id: existing.id },
          data: { name: dto.parentName },
          select: userSummarySelect,
        });
      }

      return existing;
    }

    if (!dto.parentName) {
      throw new BadRequestException(
        "parentName is required when creating a parent",
      );
    }

    return this.prisma.user.create({
      data: {
        role: UserRole.parent,
        name: dto.parentName,
        phone: dto.parentPhone,
      },
      select: userSummarySelect,
    });
  }

  private async assertPhoneAvailable(
    phone: string,
    role: UserRole,
    exceptUserId?: string,
  ) {
    const existing = await this.prisma.user.findUnique({
      where: { role_phone: { role, phone } },
      select: {
        id: true,
      },
    });

    if (existing && existing.id !== exceptUserId) {
      const label = role === UserRole.teacher ? "教师" : "家长";
      throw new ConflictException(`该手机号已存在${label}账号，请勿重复创建`);
    }
  }

  private async assertUserWithRoleExists(
    id: string,
    role: UserRole,
    label: string,
  ) {
    const user = await this.prisma.user.findFirst({
      where: {
        id,
        role,
      },
      select: userSummarySelect,
    });

    if (!user) {
      throw new NotFoundException(`${label} not found`);
    }

    return user;
  }

  private async countCampusReferences(
    id: string,
  ): Promise<CampusReferenceCounts> {
    const [
      classes,
      researchActivities,
      pickupRecords,
      trainingPermissionGrants,
      trainingAssignments,
      trainingSafetyCredentials,
      trainingSafetyRecords,
      trainingFeatureFlags,
      trainingAuditRecords,
    ] = await Promise.all([
      this.prisma.class.count({ where: { campusId: id } }),
      this.prisma.researchActivity.count({ where: { campusId: id } }),
      this.prisma.pickupRecord.count({ where: { campusId: id } }),
      this.prisma.trainingPermissionGrant.count({ where: { campusId: id } }),
      this.prisma.trainingAssignment.count({ where: { campusId: id } }),
      this.prisma.trainingSafetyCredential.count({ where: { campusId: id } }),
      this.prisma.trainingSafetyRecord.count({ where: { campusId: id } }),
      this.prisma.trainingFeatureFlag.count({ where: { campusId: id } }),
      this.prisma.trainingAuditRecord.count({ where: { campusId: id } }),
    ]);

    return {
      classes,
      researchActivities,
      pickupRecords,
      trainingPermissionGrants,
      trainingAssignments,
      trainingSafetyCredentials,
      trainingSafetyRecords,
      trainingFeatureFlags,
      trainingAuditRecords,
    };
  }

  private referenceCountTotal(references: CampusReferenceCounts) {
    return Object.values(references).reduce((sum, count) => sum + count, 0);
  }

  private async assertCampusNameAvailable(
    tx: Prisma.TransactionClient,
    name: string,
    exceptId?: string,
  ) {
    if (!name) {
      throw new BadRequestException("校区名称不能为空");
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`campus:${name}`}))`;
    const existing = exceptId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Campus"
          WHERE BTRIM("name") = ${name} AND "id" <> ${exceptId}
          LIMIT 1
        `
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Campus"
          WHERE BTRIM("name") = ${name}
          LIMIT 1
        `;

    if (existing.length > 0) {
      throw this.campusNameConflict(name);
    }
  }

  private campusNameConflict(name: string) {
    return new ConflictException({
      code: "CAMPUS_NAME_CONFLICT",
      message: `校区名称“${name}”已存在`,
    });
  }

  private campusReferenceConflict(references: CampusReferenceCounts) {
    return new ConflictException({
      code: "CAMPUS_HAS_REFERENCES",
      message: "该校区仍有关联业务数据，不能删除",
      details: { references },
    });
  }

  private async assertCampusExists(id: string) {
    const campus = await this.prisma.campus.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!campus) {
      throw new NotFoundException("校区不存在");
    }
  }

  private async assertClassExists(id: string) {
    const klass = await this.prisma.class.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!klass) {
      throw new NotFoundException("Class not found");
    }
  }

  private async assertStudentExists(id: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!student) {
      throw new NotFoundException("Student not found");
    }
  }

  private async assertWorkflowTemplateExists(id: string) {
    const template = await this.prisma.workflowTemplate.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!template) {
      throw new NotFoundException("Workflow template not found");
    }
  }

  private assertUniqueStepKeys(steps: Array<{ stepKey: string }>) {
    const keys = new Set<string>();
    for (const step of steps) {
      if (keys.has(step.stepKey)) {
        throw new ConflictException("Workflow template stepKey must be unique");
      }
      keys.add(step.stepKey);
    }
  }

  private normalizeOptionalId(value: string | null | undefined) {
    if (value === undefined || value === null || value === "") {
      return null;
    }

    return value;
  }

  private normalizeOptionalText(value: string | null | undefined) {
    if (value === undefined) return undefined;
    return value?.trim() || null;
  }

  private campusRecordSelect() {
    return {
      id: true,
      name: true,
      address: true,
      phone: true,
      createdAt: true,
      updatedAt: true,
    } satisfies Prisma.CampusSelect;
  }

  private campusSelect() {
    return {
      ...this.campusRecordSelect(),
      _count: {
        select: {
          classes: true,
        },
      },
    } satisfies Prisma.CampusSelect;
  }

  private classSelect() {
    return {
      id: true,
      campusId: true,
      name: true,
      teacherId: true,
      createdAt: true,
      updatedAt: true,
      campus: {
        select: {
          id: true,
          name: true,
        },
      },
      teacher: {
        select: userSummarySelect,
      },
      _count: {
        select: {
          students: true,
        },
      },
    } satisfies Prisma.ClassSelect;
  }

  private studentSelect() {
    return {
      id: true,
      classId: true,
      name: true,
      gender: true,
      birthday: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      class: {
        select: {
          id: true,
          name: true,
          campus: {
            select: {
              id: true,
              name: true,
            },
          },
          teacher: {
            select: userSummarySelect,
          },
        },
      },
      guardians: {
        select: this.guardianSelect(),
      },
    } satisfies Prisma.StudentSelect;
  }

  private guardianSelect() {
    return {
      id: true,
      relation: true,
      isPrimary: true,
      canReceiveNotice: true,
      canSubmitHomework: true,
      canViewGrowth: true,
      canPickup: true,
      status: true,
      remark: true,
      studentId: true,
      parentId: true,
      createdAt: true,
      updatedAt: true,
      parent: {
        select: userSummarySelect,
      },
    } satisfies Prisma.StudentGuardianSelect;
  }

  private workflowTemplateSelect() {
    return {
      id: true,
      name: true,
      version: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      steps: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          stepKey: true,
          name: true,
          timeRange: true,
          sortOrder: true,
          requirePhoto: true,
        },
      },
      _count: { select: { sessions: true } },
    } satisfies Prisma.WorkflowTemplateSelect;
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    );
  }

  private isForeignKeyConstraintError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    );
  }

  private isRecordNotFoundError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    );
  }
}
