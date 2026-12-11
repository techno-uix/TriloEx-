import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUserApi: vi.fn(),
  getUser: vi.fn(),
  setCustomUserClaims: vi.fn(),
  updateUser: vi.fn(),
  revokeRefreshTokens: vi.fn(),
  guardedPermissionsChange: vi.fn(),
  guardedRoleChange: vi.fn(),
  guardedDisabledChange: vi.fn(),
  writeAuditLog: vi.fn(),
}));

vi.mock("@/lib/users/server", () => ({
  requireAuthenticatedUserApi: mocks.requireAuthenticatedUserApi,
  writeAuditLog: mocks.writeAuditLog,
}));

vi.mock("@/lib/firebase/admin", () => ({
  getFirebaseAdminAuth: () => ({
    getUser: mocks.getUser,
    setCustomUserClaims: mocks.setCustomUserClaims,
    updateUser: mocks.updateUser,
    revokeRefreshTokens: mocks.revokeRefreshTokens,
  }),
}));

vi.mock("@/lib/db/document-store", () => ({
  getAppDb: () => ({
    collection: () => ({ doc: () => ({ set: vi.fn() }) }),
  }),
}));

vi.mock("@/lib/users/guarded-mutations", () => ({
  guardedPermissionsChange: mocks.guardedPermissionsChange,
  guardedRoleChange: mocks.guardedRoleChange,
  guardedDisabledChange: mocks.guardedDisabledChange,
  restoreDisabledState: vi.fn(),
}));

import { PATCH } from "@/app/api/users/[uid]/route";

const context = { params: Promise.resolve({ uid: "target-user" }) };

function request(body: unknown) {
  return new Request("http://localhost/api/users/target-user", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("user access update route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUserApi.mockResolvedValue({
      profile: { id: "master-user", role: "MASTER" },
      response: null,
    });
    mocks.getUser.mockResolvedValue({
      uid: "target-user",
      customClaims: { role: "USER" },
      displayName: "Staff member",
    });
    mocks.updateUser.mockResolvedValue(undefined);
  });

  it("rejects invalid permission payloads with 422", async () => {
    const response = await PATCH(
      request({
        action: "setPermissions",
        permissions: { addExpense: "yes" },
      }),
      context,
    );

    expect(response.status).toBe(422);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("allows a USER to manage another account's permissions", async () => {
    mocks.requireAuthenticatedUserApi.mockResolvedValue({
      profile: { id: "staff-user", role: "USER" },
      response: null,
    });
    const permissions = {
      viewOwnTransactions: true,
      addIncome: true,
      addExpense: true,
      deleteOwnTransactions: false,
      exportCsv: true,
      viewSuggestions: true,
    };
    mocks.guardedPermissionsChange.mockResolvedValue({
      role: "USER",
      previousPermissions: {
        viewOwnTransactions: true,
        addIncome: false,
        addExpense: true,
        deleteOwnTransactions: false,
        exportCsv: false,
        viewSuggestions: true,
      },
      permissions,
    });

    const response = await PATCH(
      request({ action: "setPermissions", permissions }),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.setCustomUserClaims).toHaveBeenCalledWith("target-user", {
      role: "USER",
      permissions,
    });
    expect(mocks.revokeRefreshTokens).toHaveBeenCalledWith("target-user");
    expect(mocks.writeAuditLog).toHaveBeenCalledWith(
      expect.any(Request),
      "staff-user",
      "permissions_changed",
      "target-user",
    );
  });

  it("allows role changes regardless of legacy MASTER safeguards", async () => {
    mocks.guardedRoleChange.mockResolvedValue({
      allowed: true,
      changed: true,
      currentRole: "MASTER",
      previousPermissions: {},
      permissions: {},
      previousFullName: "Admin",
    });
    const response = await PATCH(
      request({ action: "changeRole", role: "USER" }),
      context,
    );

    expect(response.status).toBe(200);
  });

  it("allows disabling an account regardless of legacy MASTER safeguards", async () => {
    mocks.guardedDisabledChange.mockResolvedValue({
      allowed: true,
      changed: true,
      currentDisabled: false,
    });
    const response = await PATCH(
      request({ action: "setDisabled", disabled: true }),
      context,
    );

    expect(response.status).toBe(200);
  });
});
