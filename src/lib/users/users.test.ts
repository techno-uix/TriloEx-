import { describe, expect, it } from "vitest";
import {
  can,
  canManageUsers,
  allowedNavigation,
  PERMISSIONS,
} from "@/lib/permissions";
import { canChangeUserRole, canDisableUser } from "@/lib/users/guards";
import { createUserSchema, updateUserSchema } from "@/lib/users/validation";

describe("user management permission guard", () => {
  it("allows all signed-in roles to manage users and access every page", () => {
    expect(canManageUsers("MASTER")).toBe(true);
    expect(canManageUsers("USER")).toBe(true);
    expect(allowedNavigation("MASTER").some((item) => item.href === "/business-analytics")).toBe(true);
    expect(allowedNavigation("USER").some((item) => item.href === "/users")).toBe(true);
  });

  it("grants every supported permission to every authenticated role", () => {
    for (const permission of PERMISSIONS) {
      expect(can({ role: "USER" }, permission)).toBe(
        true,
      );
    }
    expect(can({
      role: "USER",
      permissions: { addIncome: false, exportCsv: false },
    }, "addIncome")).toBe(true);
    expect(can({ role: "MASTER" }, "deleteOwnTransactions")).toBe(true);
  });
});

describe("role-neutral user administration", () => {
  it("allows changing any account role", () => {
    expect(
      canChangeUserRole({
        actorUid: "admin",
        targetUid: "other",
        currentRole: "MASTER",
        nextRole: "USER",
        otherMasterCount: 0,
      }),
    ).toBe(true);
  });

  it("allows self role changes and disabling any account", () => {
    expect(
      canChangeUserRole({
        actorUid: "admin",
        targetUid: "admin",
        currentRole: "MASTER",
        nextRole: "USER",
        otherMasterCount: 0,
      }),
    ).toBe(true);
    expect(
      canDisableUser({
        actorUid: "admin",
        targetUid: "admin",
        currentRole: "MASTER",
        otherMasterCount: 0,
      }),
    ).toBe(true);
  });
});

describe("user management schemas", () => {
  it("normalizes email and accepts temporary-password accounts", () => {
    const parsed = createUserSchema.parse({
      full_name: "Staff Member",
      email: "Staff@Example.com",
      role: "USER",
      temporary_password: "Strong-long-password-123",
    });

    expect(parsed.email).toBe("staff@example.com");
  });

  it("requires a temporary password unless sending an invite", () => {
    expect(
      createUserSchema.safeParse({
        full_name: "Staff Member",
        email: "staff@example.com",
        role: "USER",
      }).success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({
        full_name: "Staff Member",
        email: "staff@example.com",
        role: "USER",
        send_invite: true,
      }).success,
    ).toBe(true);
  });

  it("rejects unsupported roles and user update actions", () => {
    expect(
      createUserSchema.safeParse({
        full_name: "Staff Member",
        email: "staff@example.com",
        role: "OWNER",
        temporary_password: "Strong-long-password-123",
      }).success,
    ).toBe(false);
    expect(updateUserSchema.safeParse({ action: "deleteUser" }).success).toBe(false);
    expect(
      updateUserSchema.safeParse({
        action: "setPermissions",
        permissions: { addExpense: true },
      }).success,
    ).toBe(false);
    expect(
      updateUserSchema.safeParse({
        action: "setPermissions",
        permissions: {
          viewOwnTransactions: true,
          addIncome: false,
          addExpense: true,
          deleteOwnTransactions: false,
          exportCsv: false,
          viewSuggestions: true,
        },
      }).success,
    ).toBe(true);
  });
});
