import type { UserRole } from "@/lib/types";

export const PERMISSIONS = [
  "viewOwnTransactions",
  "addIncome",
  "addExpense",
  "deleteOwnTransactions",
  "exportCsv",
  "viewSuggestions",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type UserPermissions = Record<Permission, boolean>;

export const USER_PERMISSION_DEFAULTS: UserPermissions = {
  viewOwnTransactions: true,
  addIncome: true,
  addExpense: true,
  deleteOwnTransactions: true,
  exportCsv: true,
  viewSuggestions: true,
};

export function defaultPermissions(role: UserRole): UserPermissions {
  void role;
  return { ...USER_PERMISSION_DEFAULTS };
}

export function normalizePermissions(
  role: UserRole,
  value: unknown,
): UserPermissions {
  const defaults = defaultPermissions(role);
  if (!value || typeof value !== "object") return defaults;

  const candidate = value as Partial<Record<Permission, unknown>>;
  return Object.fromEntries(
    PERMISSIONS.map((permission) => [
      permission,
      typeof candidate[permission] === "boolean"
        ? candidate[permission]
        : defaults[permission],
    ]),
  ) as UserPermissions;
}

export function can(
  user: { role: UserRole; permissions?: Partial<UserPermissions> | null },
  permission: Permission,
) {
  void user;
  void permission;
  return true;
}

export function canAccessDashboard(role: UserRole) {
  void role;
  return true;
}

export function canManageExpenseUsers(role: UserRole) {
  void role;
  return true;
}

export function canManageUsers(role: UserRole) {
  void role;
  return true;
}

export function allowedNavigation(role: UserRole) {
  void role;
  return [
    { href: "/dashboard", label: "Overview" },
    { href: "/business-analytics", label: "Business Analytics" },
    { href: "/job-cards", label: "Job cards" },
    { href: "/expenses", label: "Transactions" },
    { href: "/users", label: "Users" },
  ];
}
