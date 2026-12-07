"use server";

import { type AdminRole, prisma } from "@repo/database";
import type { Db } from "@repo/catalog";
import { requirePermission } from "@/lib/auth";
import { auth as authInstance } from "@/lib/auth-server";
import { ADMIN_ROLES } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ActionError, run } from "./result";

// The role arrives from the browser; the TS type on the argument is not a
// runtime check. Better Auth's signUpEmail validates the email with the same
// z.email(), so checking it here first rejects nothing it would have taken.
const roleSchema = z.enum(ADMIN_ROLES);

/** Any fixed number: it only has to be the same for every role change. */
const STAFF_ROLES_LOCK = 482_031_001;

/**
 * Runs a role change or revocation while holding a transaction-scoped lock,
 * so two managers acting at once (each demoting or revoking the other) run
 * one after the other and the second sees the first's result.
 */
function withStaffLock<T>(fn: (tx: Db) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STAFF_ROLES_LOCK}::bigint)`;
    return fn(tx);
  });
}

/**
 * Refuses a change that would leave no manager who can still sign in, since
 * only a manager can manage the team. A manager whose access was revoked
 * still has the role but no account, so they do not count.
 */
async function assertAnotherActiveManager(tx: Db, adminId: string) {
  const target = await tx.admin.findUnique({ where: { id: adminId }, select: { role: true } });
  if (target?.role !== "MANAGER") return;
  const others = await tx.admin.count({
    where: { id: { not: adminId }, role: "MANAGER", accounts: { some: {} } },
  });
  if (others === 0) {
    const t = await getTranslations("Team");
    throw new ActionError(t("errors.lastManager"));
  }
}

/**
 * Creates a new admin/staff account. This is the only way an account gets
 * created now — /sign-up is gone, so only a manager (gated by
 * the staff:manage permission) can reach this. Internally still goes through Better Auth's
 * own signUpEmail so the password is hashed exactly the way it expects; the
 * public route it used to be reachable from is what's removed, not the
 * underlying signup logic.
 */
export async function createStaffAccount(input: {
  email: string;
  name: string;
  password: string;
  role: AdminRole;
}) {
  return run(async () => {
    await requirePermission("staff:manage");
    // Lowercased as signUpEmail stores it: the role update below looks the row up by email.
    const data = { ...input, email: z.email().parse(input.email).toLowerCase(), role: roleSchema.parse(input.role) };

    if (data.password.length < 12) {
      const t = await getTranslations("Team");
      throw new ActionError(t("errors.passwordTooShort"));
    }

    const existing = await prisma.admin.findUnique({ where: { email: data.email } });
    if (existing) {
      const t = await getTranslations("Team");
      throw new ActionError(t("errors.emailExists"));
    }

    await authInstance.api.signUpEmail({
      body: { email: data.email, password: data.password, name: data.name },
    });

    const admin = await prisma.admin.update({
      where: { email: data.email },
      data: { role: data.role },
      select: { id: true },
    });

    revalidatePath("/dashboard/team");
    return admin;
  });
}

export async function updateAdminRole(adminId: string, rawRole: AdminRole) {
  return run(async () => {
    const manager = await requirePermission("staff:manage");
    const role = roleSchema.parse(rawRole);
    // The last way into team management is your own; handing it away is
    // done by making someone else a manager first.
    if (adminId === manager.id && role !== "MANAGER") {
      const t = await getTranslations("Team");
      throw new ActionError(t("errors.cantDemoteSelf"));
    }
    const admin = await withStaffLock(async (tx) => {
      if (role !== "MANAGER") await assertAnotherActiveManager(tx, adminId);
      return tx.admin.update({ where: { id: adminId }, data: { role }, select: { id: true } });
    });
    revalidatePath("/dashboard/team");
    return admin;
  });
}

/**
 * Takes an employee's access away: their sign-in and every open session go,
 * so they cannot reach the admin again. Their row stays — quotations they
 * created and the activity they left keep their name — which is also why
 * this is not a delete: the database would refuse one while they have
 * quotations. Open quotations they own are handed on first, so no offer is
 * left with nobody answerable for it.
 */
export async function revokeAdminAccess(adminId: string) {
  return run(async () => {
    const manager = await requirePermission("staff:manage");
    const t = await getTranslations("Team");
    if (adminId === manager.id) throw new ActionError(t("errors.cantRevokeSelf"));

    const open = await prisma.quotation.count({ where: { ownerId: adminId, status: { in: ["DRAFT", "SENT"] } } });
    if (open > 0) throw new ActionError(t("errors.revokeHasQuotations", { count: open }));

    await withStaffLock(async (tx) => {
      await assertAnotherActiveManager(tx, adminId);
      await tx.adminSession.deleteMany({ where: { adminId } });
      await tx.adminAccount.deleteMany({ where: { adminId } });
    });
    revalidatePath("/dashboard/team");
  });
}
