import { DomainError } from "../domain/errors.js";
import { verifyToken } from "../lib/token.js";

export function createGuards({ authService, tokenSecret }) {
  async function requireUser(request) {
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string") {
      throw new DomainError("UNAUTHENTICATED", "A valid bearer token is required");
    }
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) {
      throw new DomainError("UNAUTHENTICATED", "A valid bearer token is required");
    }
    const claims = verifyToken(match[1], tokenSecret);
    const user = await authService.getUserById(claims.id);
    if (user.role !== claims.role || user.isAdmin !== claims.isAdmin) {
      throw new DomainError("UNAUTHENTICATED", "A valid bearer token is required");
    }
    return user;
  }

  function requireRole(...roles) {
    return async (request) => {
      const user = await requireUser(request);
      if (!roles.includes(user.role)) {
        throw new DomainError("FORBIDDEN", "Your account cannot perform this action");
      }
      if (user.role === "organizer" && user.status !== "active") {
        throw new DomainError("FORBIDDEN", "This organizer account is awaiting approval");
      }
      return user;
    };
  }

  async function requireAdmin(request) {
    const user = await requireUser(request);
    if (!user.isAdmin) {
      throw new DomainError("FORBIDDEN", "Admin access is required");
    }
    return user;
  }

  return { requireUser, requireRole, requireAdmin };
}
