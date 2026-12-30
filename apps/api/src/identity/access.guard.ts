import {
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";
import { platformRoleCan, type FeatureKey, type Permission, type PlatformCapability } from "@callcenter/contracts";
import { actorOf } from "../audit/audit.js";
import { AppError, forbidden } from "../common/errors.js";
import { AccessService } from "./access.service.js";
import { AUTH, type Auth } from "./auth.js";

type Access =
  | { kind: "public" }
  | { kind: "signed-in" }
  | { kind: "platform"; capability: PlatformCapability }
  | { kind: "workspace"; permission: Permission };

const ACCESS = "access";
const FEATURE = "feature";
export const Public = () => SetMetadata(ACCESS, { kind: "public" } satisfies Access);
export const SignedIn = () => SetMetadata(ACCESS, { kind: "signed-in" } satisfies Access);
export const PlatformCan = (capability: PlatformCapability) =>
  SetMetadata(ACCESS, { kind: "platform", capability } satisfies Access);
/** Needs a `:slug` route parameter. */
export const WorkspaceCan = (permission: Permission) =>
  SetMetadata(ACCESS, { kind: "workspace", permission } satisfies Access);

/** For a whole controller: the call center's plan must include this feature. */
export const NeedsFeature = (feature: FeatureKey) => SetMetadata(FEATURE, feature);

const fromRequest = <T>(read: (request: Request) => T) =>
  createParamDecorator((_: unknown, context: ExecutionContext) => read(context.switchToHttp().getRequest<Request>()));
export const CurrentViewer = fromRequest((request) => request.viewer!);
export const CurrentActor = fromRequest(actorOf);
export const CurrentWorkspace = fromRequest((request) => request.workspace!);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<Access | undefined>(ACCESS, [
      context.getHandler(),
      context.getClass(),
    ]);
    // A route without a rule is a mistake, so it stays shut.
    if (!rule) throw forbidden("forbidden", "You do not have access to this");
    if (rule.kind === "public") return true;

    const request = context.switchToHttp().getRequest<Request>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new AppError(HttpStatus.UNAUTHORIZED, "signed_out", "Sign in to continue");
    const { id, name, email, twoFactorEnabled } = session.user;
    const viewer = { id, name, email, twoFactorEnabled: Boolean(twoFactorEnabled) };
    request.viewer = viewer;

    if (rule.kind === "platform") {
      const role = await this.access.platformRole(viewer.id);
      if (!role || !platformRoleCan(role, rule.capability)) {
        throw forbidden("forbidden", "You do not have access to this");
      }
      if (!viewer.twoFactorEnabled) {
        throw forbidden("two_factor_required", "Turn on two-factor sign-in to continue");
      }
      request.platformRole = role;
    }
    if (rule.kind === "workspace") {
      const workspace = await this.access.enterWorkspace(viewer, String(request.params.slug));
      if (!workspace.viewer.permissions.includes(rule.permission)) {
        throw forbidden("forbidden", "Your role does not allow this");
      }
      const feature = this.reflector.get<FeatureKey | undefined>(FEATURE, context.getClass());
      if (feature && !workspace.features.includes(feature)) {
        throw forbidden("feature_off", "Your plan does not include this");
      }
      request.workspace = workspace;
    }
    return true;
  }
}
