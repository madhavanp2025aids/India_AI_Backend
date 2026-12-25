import { pathToFileURL } from "node:url";
import { env } from "../config/env.js";
import { hashPassword } from "./auth.js";
import { prisma } from "./db.js";
import { PrismaUserStore, type UserStore } from "./userStore.js";

export async function seedAdmin(userStore: UserStore = new PrismaUserStore()) {
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  const admin = await userStore.upsertAdmin({
    email: env.ADMIN_EMAIL,
    passwordHash,
    name: env.ADMIN_NAME,
  });
  return admin;
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  seedAdmin()
    .then((admin) => {
      console.log(`Seeded admin user: ${admin.email} (${admin.role})`);
    })
    .catch((err) => {
      console.error("Failed to seed admin:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
