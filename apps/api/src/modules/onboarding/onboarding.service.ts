import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { TrainingAssignmentService } from "../training/training-assignment.service";
import { AuthService } from "../auth/auth.service";
import { JwtService } from "../auth/jwt.service";
import { AdminLoginThrottleService } from "../auth/admin-login-throttle.service";
import {
  canAccessTeacherBusiness,
  teacherDutyInclude,
} from "../auth/teacher-duty";
import {
  InvitationDto,
  PlacementDto,
  TeacherRegisterDto,
} from "./onboarding.dto";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function assertRegistrationEnabled() {
  if (
    process.env.TEACHER_SELF_REGISTRATION_ENABLED !== "true" ||
    process.env.CENTRAL_TRAINING_ENABLED !== "true"
  )
    throw new ForbiddenException("教师自主注册暂未开放，请联系管理员");
}
@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: TrainingAssignmentService,
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
    private readonly throttle: AdminLoginThrottleService,
  ) {}

  async phone(bindingToken: string, phoneCode: string, ip: string) {
    assertRegistrationEnabled();
    this.throttle.assertAllowed(`registration-phone:${ip}`, ip, "registration");
    this.throttle.recordFailure(`registration-phone:${ip}`, ip, "registration");
    return this.auth.verifyTeacherRegistrationPhone(bindingToken, phoneCode);
  }

  async register(dto: TeacherRegisterDto, ip: string) {
    assertRegistrationEnabled();
    this.throttle.assertAllowed("invalid-registration-token", ip, "registration-invalid");
    let identity: { openid: string; phone: string };
    try { identity = this.jwt.verifyTeacherRegistration(dto.registrationToken); }
    catch (error) { this.throttle.recordFailure("invalid-registration-token", ip, "registration-invalid"); throw error; }
    this.throttle.assertAllowed(identity.phone, ip, "registration");
    this.throttle.recordFailure(identity.phone, ip, "registration");
    const user = await this.prisma.$transaction(
      async (tx) => {
        // The role is part of both lock keys and unique indexes. Never merge a parent identity.
        for (const key of [
          `teacher:openid:${identity.openid}`,
          `teacher:phone:${identity.phone}`,
        ].sort())
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        const owners = await tx.user.findMany({
          where: {
            role: "teacher",
            OR: [{ phone: identity.phone }, { wechatOpenid: identity.openid }],
          },
        });
        if (owners.length > 1)
          throw new ConflictException(
            "手机号与微信已关联不同教师，请联系管理员",
          );
        if (owners[0]) {
          const existing = owners[0];
          if (
            existing.status !== "active" ||
            existing.employmentStatus === "resigned"
          )
            throw new ForbiddenException("账号已停用或离职，请联系管理员");
          if (
            existing.phone !== identity.phone ||
            (existing.wechatOpenid && existing.wechatOpenid !== identity.openid)
          )
            throw new ConflictException("手机号或微信已绑定其他教师账号");
          const bound = await tx.user.updateMany({
            where: {
              id: existing.id,
              status: "active",
              employmentStatus: { not: "resigned" },
              OR: [{ wechatOpenid: null }, { wechatOpenid: identity.openid }],
            },
            data: { wechatOpenid: identity.openid },
          });
          if (bound.count !== 1)
            throw new ConflictException("账号绑定已变化，请重新登录");
          // Existing teachers do not consume invitations or repeat onboarding.
          return existing;
        }
        const tokenDigest = digest(dto.invitationToken);
        await tx.$queryRaw`SELECT "id" FROM "TeacherInvitation" WHERE "tokenDigest" = ${tokenDigest} FOR UPDATE`;
        const invite = await tx.teacherInvitation.findUnique({
          where: { tokenDigest },
        });
        if (
          !invite ||
          invite.revokedAt ||
          invite.expiresAt <= new Date() ||
          invite.usedCount >= invite.maxUses
        )
          throw new BadRequestException("入职码已失效、撤销或名额已满");
        const created = await tx.user.create({
          data: {
            role: "teacher",
            name: dto.name.trim(),
            phone: identity.phone,
            wechatOpenid: identity.openid,
            employmentStatus: "prehire",
            onboarding: { create: { source: "invitation" } },
          },
        });
        await tx.teacherInvitationUse.create({
          data: { invitationId: invite.id, teacherId: created.id },
        });
        await tx.teacherInvitation.update({
          where: { id: invite.id },
          data: { usedCount: { increment: 1 } },
        });
        await this.assignments.createCentralOnboardingInTransaction(
          tx,
          created.id,
          null,
        );
        await this.audit(
          tx,
          created.id,
          "teacher.onboarding.register",
          created.id,
          { invitationId: invite.id },
        );
        return created;
      },
      { timeout: 30000 },
    );
    return {
      data: {
        status: "authenticated",
        token: this.jwt.sign({ sub: user.id, role: "teacher" }),
        user: {
          id: user.id,
          role: user.role,
          name: user.name,
          phone: user.phone,
        },
      },
    };
  }

  async invitations() {
    return {
      data: await this.prisma.teacherInvitation.findMany({
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          sourceCampusId: true,
          sourceCampus: { select: { name: true } },
          maxUses: true,
          usedCount: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
        },
      }),
    };
  }
  async createInvitation(actorId: string, dto: InvitationDto) {
    const token = randomBytes(16).toString("hex");
    const invite = await this.prisma.$transaction(async (tx) => {
      if (
        dto.sourceCampusId &&
        !(await tx.campus.findUnique({ where: { id: dto.sourceCampusId } }))
      )
        throw new BadRequestException("推荐校区不存在");
      const created = await tx.teacherInvitation.create({
        data: {
          tokenDigest: digest(token),
          createdById: actorId,
          sourceCampusId: dto.sourceCampusId,
          expiresAt: new Date(Date.now() + (dto.validDays ?? 7) * 86400000),
          maxUses: dto.maxUses ?? 50,
        },
      });
      await this.audit(tx, actorId, "teacher.invitation.create", created.id, {
        maxUses: created.maxUses,
      });
      return created;
    });
    // Raw token is returned once and is never written to an audit log or stored in plaintext.
    return {
      data: {
        id: invite.id,
        token,
        expiresAt: invite.expiresAt,
        path: `pages/login/index?invite=${token}`,
      },
    };
  }
  async qr(id: string, token: string) {
    const invite = await this.prisma.teacherInvitation.findUnique({
      where: { id },
    });
    if (
      !invite ||
      invite.tokenDigest !== digest(token) ||
      invite.revokedAt ||
      invite.expiresAt <= new Date()
    )
      throw new BadRequestException("入职码无效");
    return { data: { image: await this.auth.teacherInvitationQr(token) } };
  }
  async revokeInvitation(actorId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.teacherInvitation.update({
        where: { id },
        data: { revokedAt: new Date() },
      });
      await this.audit(tx, actorId, "teacher.invitation.revoke", id, {});
      return { data: { id: result.id, revokedAt: result.revokedAt } };
    });
  }
  async teachers() {
    const users = await this.prisma.user.findMany({
      where: { role: "teacher", legacyTeacherAccess: false },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        employmentStatus: true,
        onboarding: true,
        placements: {
          where: { endedAt: null },
          include: { campus: { select: { name: true } } },
        },
        safetyCredentials: true,
        trainingAssignments: {
          orderBy: { assignedAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            scope: true,
            _count: { select: { courses: true } },
          },
        },
      },
    });
    return { data: users };
  }
  async history(teacherId: string) {
    return {
      data: await this.prisma.teacherPlacement.findMany({
        where: { teacherId },
        orderBy: { startedAt: "desc" },
        include: {
          campus: { select: { name: true } },
          createdBy: { select: { name: true } },
        },
      }),
    };
  }
  async initialize(actorId: string, teacherId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const teacher = await tx.user.findUnique({
          where: { id: teacherId },
          include: { onboarding: true },
        });
        if (
          !teacher ||
          teacher.role !== "teacher" ||
          teacher.legacyTeacherAccess ||
          teacher.onboarding?.stage !== "training" ||
          teacher.status !== "active"
        )
          throw new BadRequestException("仅支持为培训中的新教师初始化培训");
        return {
          data: await this.assignments.createCentralOnboardingInTransaction(
            tx,
            teacherId,
            actorId,
          ),
        };
      },
      { timeout: 30000 },
    );
  }
  async place(actorId: string, teacherId: string, dto: PlacementDto) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, teacherId);
        const teacher = await tx.user.findUnique({
          where: { id: teacherId },
          include: teacherDutyInclude,
        });
        if (
          !teacher ||
          teacher.role !== "teacher" ||
          teacher.legacyTeacherAccess
        )
          throw new NotFoundException("新入职教师不存在");
        if (
          !["qualified", "on_duty", "suspended"].includes(
            teacher.onboarding?.stage ?? "",
          )
        )
          throw new ConflictException("教师尚未取得培训合格资格");
        // Reuse the same authoritative checks as the business guard, without granting access early.
        const candidate = {
          ...teacher,
          teacherPositions: [dto.position],
          teacherPosition: dto.position,
          teachingClasses: dto.classIds.map((id) => ({
            id,
            campusId: dto.campusId,
          })),
          managedCampuses:
            dto.position === "supervisor" ? [{ id: dto.campusId }] : [],
          employmentStatus: "employed" as const,
          onboarding: teacher.onboarding && {
            ...teacher.onboarding,
            stage: "on_duty" as const,
          },
          placements: [
            {
              id: "candidate",
              teacherId,
              campusId: dto.campusId,
              position: dto.position,
              classIds: dto.classIds,
              createdById: actorId,
              startedAt: new Date(),
              endedAt: null,
            },
          ],
        };
        if (
          teacher.employmentStatus === "resigned" ||
          !canAccessTeacherBusiness(candidate)
        )
          throw new ConflictException(
            "账号、七门培训或当前安全资格不满足上岗条件",
          );
        if (!(await tx.campus.findUnique({ where: { id: dto.campusId } })))
          throw new BadRequestException("校区不存在");
        if (dto.position === "teacher" && !dto.classIds.length)
          throw new BadRequestException("教师至少需要分配一个班级");
        // Serialize class assignment; never silently replace another teacher.
        for (const classId of [...dto.classIds].sort())
          await tx.$queryRaw`SELECT "id" FROM "Class" WHERE "id" = ${classId} FOR UPDATE`;
        const classes = await tx.class.findMany({
          where: { id: { in: dto.classIds }, campusId: dto.campusId },
        });
        if (
          classes.length !== dto.classIds.length ||
          classes.some((c) => c.teacherId && c.teacherId !== teacherId)
        )
          throw new ConflictException("班级不属于目标校区或已分配其他教师");
        const current = teacher.placements[0];
        if (
          teacher.onboarding?.stage === "on_duty" &&
          current?.campusId === dto.campusId &&
          current.position === dto.position &&
          [...current.classIds].sort().join() ===
            [...dto.classIds].sort().join()
        )
          return { data: current };
        const now = new Date();
        await tx.teacherPlacement.updateMany({
          where: { teacherId, endedAt: null },
          data: { endedAt: now },
        });
        await tx.class.updateMany({
          where: { teacherId },
          data: { teacherId: null },
        });
        await tx.class.updateMany({
          where: { id: { in: dto.classIds }, campusId: dto.campusId },
          data: { teacherId },
        });
        await tx.user.update({
          where: { id: teacherId },
          data: {
            employmentStatus: "employed",
            teacherPosition: dto.position,
            teacherPositions: [dto.position],
            managedCampuses: {
              set: dto.position === "supervisor" ? [{ id: dto.campusId }] : [],
            },
          },
        });
        const placement = await tx.teacherPlacement.create({
          data: {
            teacherId,
            campusId: dto.campusId,
            position: dto.position,
            classIds: dto.classIds,
            createdById: actorId,
            startedAt: now,
          },
        });
        await tx.teacherOnboarding.update({
          where: { teacherId },
          data: { stage: "on_duty", onDutyAt: now },
        });
        await this.audit(tx, actorId, "teacher.placement.assign", teacherId, {
          placementId: placement.id,
          campusId: dto.campusId,
          classIds: dto.classIds,
          reason: dto.reason,
        });
        return { data: placement };
      },
      { timeout: 30000 },
    );
  }
  async restrict(
    actorId: string,
    teacherId: string,
    action: "suspended" | "withdrawn",
    reason: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, teacherId);
      const user = await tx.user.findUnique({
        where: { id: teacherId },
        include: { onboarding: true },
      });
      if (!user || user.legacyTeacherAccess || !user.onboarding)
        throw new NotFoundException("入职记录不存在");
      await tx.teacherOnboarding.update({
        where: { teacherId },
        data: { stage: action },
      });
      await tx.teacherPlacement.updateMany({
        where: { teacherId, endedAt: null },
        data: { endedAt: new Date() },
      });
      await tx.class.updateMany({
        where: { teacherId },
        data: { teacherId: null },
      });
      await tx.user.update({
        where: { id: teacherId },
        data: {
          managedCampuses: { set: [] },
          ...(action === "withdrawn"
            ? { employmentStatus: "resigned" as const }
            : {}),
        },
      });
      await this.audit(tx, actorId, `teacher.onboarding.${action}`, teacherId, {
        reason,
      });
      return { data: { teacherId, stage: action } };
    });
  }
  private lock(tx: Prisma.TransactionClient, teacherId: string) {
    return (async () => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`training:${teacherId}`}))`;
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${teacherId} FOR UPDATE`;
    })();
  }
  private audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    detail: Prisma.InputJsonValue,
  ) {
    return tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        targetType: "TeacherOnboarding",
        targetId,
        detail,
      },
    });
  }
}
