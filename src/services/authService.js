import { DomainError } from "../domain/errors.js";
import { newId } from "../domain/ids.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { signToken } from "../lib/token.js";

const PUBLIC_ROLES = new Set(["attendee", "organizer"]);
const ALL_ROLES = new Set(["attendee", "organizer", "staff"]);

function normalizeEmail(value) {
  if (typeof value !== "string") {
    throw new DomainError("VALIDATION", "Email is required");
  }
  const email = value.trim().toLowerCase();
  if (
    email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new DomainError("VALIDATION", "Enter a valid email address");
  }
  return email;
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < 8) {
    throw new DomainError("VALIDATION", "Password must be at least 8 characters");
  }
  if (Buffer.byteLength(password, "utf8") > 1024) {
    throw new DomainError("VALIDATION", "Password is too long");
  }
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    status: user.status,
    isAdmin: user.isAdmin,
    createdAt: user.createdAt,
  };
}

function requireObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError("VALIDATION", "Request body must be an object");
  }
  return value;
}

export function createAuthService(repository, tokenSecret) {
  if (typeof tokenSecret !== "string" || Buffer.byteLength(tokenSecret) < 32) {
    throw new TypeError("TOKEN_SECRET must contain at least 32 bytes");
  }

  function issueSession(user) {
    return { token: signToken(user, tokenSecret), user: publicUser(user) };
  }

  async function createAccount({ email: inputEmail, password, role, isAdmin = false }) {
    const email = normalizeEmail(inputEmail);
    validatePassword(password);
    if (!ALL_ROLES.has(role)) {
      throw new DomainError("VALIDATION", "Role must be attendee, organizer, or staff");
    }

    const user = {
      id: newId(),
      email,
      passwordHash: await hashPassword(password),
      role,
      status: role === "organizer" ? "pending" : "active",
      isAdmin,
      createdAt: new Date().toISOString(),
    };
    await repository.createUser(user);
    return user;
  }

  return {
    async signUp(input) {
      const body = requireObject(input);
      const role = body.role ?? "attendee";
      if (role === "staff") {
        throw new DomainError("FORBIDDEN", "Staff accounts can only be created by an admin");
      }
      if (!PUBLIC_ROLES.has(role)) {
        throw new DomainError("VALIDATION", "Role must be attendee or organizer");
      }
      const user = await createAccount({
        email: body.email,
        password: body.password,
        role,
      });
      return issueSession(user);
    },

    async logIn(input) {
      const body = requireObject(input);
      const email = normalizeEmail(body.email);
      if (typeof body.password !== "string") {
        throw new DomainError("INVALID_CREDENTIALS", "Email or password is incorrect");
      }
      const user = await repository.getUserByEmail(email);
      const valid = await verifyPassword(body.password, user?.passwordHash);
      if (!user || !valid || user.status === "rejected") {
        throw new DomainError("INVALID_CREDENTIALS", "Email or password is incorrect");
      }
      return issueSession(user);
    },

    async getUserById(userId) {
      const user = await repository.getUserById(userId);
      if (!user || !user.email || !user.passwordHash || user.status === "rejected") {
        throw new DomainError("UNAUTHENTICATED", "A valid bearer token is required");
      }
      return user;
    },

    async getMe(userId) {
      return publicUser(await this.getUserById(userId));
    },

    async createInitialAdmin(inputEmail, password) {
      const user = await createAccount({
        email: inputEmail,
        password,
        role: "staff",
        isAdmin: true,
      });
      return publicUser(user);
    },

    async resetAdminPassword(inputEmail, password) {
      const email = normalizeEmail(inputEmail);
      validatePassword(password);
      const user = await repository.getUserByEmail(email);
      if (!user || user.role !== "staff" || !user.isAdmin) {
        throw new DomainError("NOT_FOUND", "Admin account not found");
      }
      user.passwordHash = await hashPassword(password);
      await repository.saveUser(user);
      return publicUser(user);
    },

    async createStaff(input) {
      const body = requireObject(input);
      const user = await createAccount({
        email: body.email,
        password: body.password,
        role: "staff",
      });
      return publicUser(user);
    },

    async listPendingOrganizers() {
      return (await repository.listUsersByRoleAndStatus("organizer", "pending"))
        .map(publicUser);
    },

    async setOrganizerStatus(userId, status) {
      if (!["active", "rejected"].includes(status)) {
        throw new TypeError("Organizer status must be active or rejected");
      }
      const user = await repository.getUserById(userId);
      if (!user || user.role !== "organizer" || user.status !== "pending") {
        throw new DomainError("NOT_FOUND", "Pending organizer account not found");
      }
      user.status = status;
      await repository.saveUser(user);
      return publicUser(user);
    },
  };
}
