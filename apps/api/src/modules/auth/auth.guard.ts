import {
  CanActivate,
  ForbiddenException,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  PREHIRE_ACCESS,
  canAccessTeacherBusiness,
  teacherDutyInclude,
} from "./teacher-duty";
import { UserStatus } from "@prisma/client";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import type { RequestWithContext } from "../common/request-context";
import { AuthUser } from "./auth.types";
import { JwtService } from "./jwt.service";

export interface AuthenticatedRequest extends RequestWithContext {
  user?: AuthUser;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractBearerToken(request);
    const payload = this.jwtService.verify(token);

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: teacherDutyInclude,
    });

    if (
      !user ||
      user.status !== UserStatus.active ||
      user.role !== payload.role
    ) {
      throw new UnauthorizedException(
        "User is not allowed to access this resource",
      );
    }

    if (
      user.role === "teacher" &&
      !this.reflector.getAllAndOverride<boolean>(PREHIRE_ACCESS, [
        context.getHandler(),
        context.getClass(),
      ]) &&
      !canAccessTeacherBusiness(user)
    ) {
      throw new ForbiddenException(
        "尚未取得正式上岗权限，仅可访问个人培训及入职信息",
      );
    }

    request.user = {
      id: user.id,
      role: user.role,
      name: user.name,
      phone: user.phone,
    };

    return true;
  }

  private extractBearerToken(request: Request): string {
    const authorization = request.headers.authorization;
    if (!authorization) {
      throw new UnauthorizedException("Missing authorization header");
    }

    const [scheme, token] = authorization.split(" ");
    if (scheme !== "Bearer" || !token) {
      throw new UnauthorizedException("Invalid authorization header");
    }

    return token;
  }
}
