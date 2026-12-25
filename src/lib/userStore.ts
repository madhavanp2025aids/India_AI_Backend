import { prisma } from "./db.js";
import type { UserRole } from "../shared.js";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}

export interface UserStore {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  create(input: CreateUserInput): Promise<UserRecord>;
  upsertAdmin(input: Omit<CreateUserInput, "role">): Promise<UserRecord>;
}

export class PrismaUserStore implements UserStore {
  async findByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    return prisma.user.findUnique({ where: { email: normalized } });
  }

  async findById(id: string): Promise<UserRecord | null> {
    return prisma.user.findUnique({ where: { id } });
  }

  async create(input: CreateUserInput): Promise<UserRecord> {
    const normalized = input.email.trim().toLowerCase();
    return prisma.user.create({
      data: {
        email: normalized,
        passwordHash: input.passwordHash,
        name: input.name,
        role: input.role,
      },
    });
  }

  async upsertAdmin(input: Omit<CreateUserInput, "role">): Promise<UserRecord> {
    const normalized = input.email.trim().toLowerCase();
    return prisma.user.upsert({
      where: { email: normalized },
      update: {
        passwordHash: input.passwordHash,
        name: input.name,
        role: "admin",
      },
      create: {
        email: normalized,
        passwordHash: input.passwordHash,
        name: input.name,
        role: "admin",
      },
    });
  }
}

export class InMemoryUserStore implements UserStore {
  private users = new Map<string, UserRecord>();
  private counter = 0;

  async findByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email === normalized) return user;
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async create(input: CreateUserInput): Promise<UserRecord> {
    const normalized = input.email.trim().toLowerCase();
    if (await this.findByEmail(normalized)) {
      throw new Error("Unique constraint failed on email");
    }
    this.counter += 1;
    const record: UserRecord = {
      id: `user_${this.counter}`,
      email: normalized,
      passwordHash: input.passwordHash,
      name: input.name,
      role: input.role,
      createdAt: new Date(),
    };
    this.users.set(record.id, record);
    return record;
  }

  async upsertAdmin(input: Omit<CreateUserInput, "role">): Promise<UserRecord> {
    const existing = await this.findByEmail(input.email);
    if (existing) {
      const updated: UserRecord = {
        ...existing,
        passwordHash: input.passwordHash,
        name: input.name,
        role: "admin",
      };
      this.users.set(existing.id, updated);
      return updated;
    }
    return this.create({ ...input, role: "admin" });
  }
}
