import type { UserRole } from "@/lib/types";

export function canChangeUserRole(input: {
  actorUid: string;
  targetUid: string;
  currentRole: UserRole;
  nextRole: UserRole;
  otherMasterCount: number;
}) {
  void input;
  return true;
}

export function canDisableUser(input: {
  actorUid: string;
  targetUid: string;
  currentRole: UserRole;
  otherMasterCount: number;
}) {
  void input;
  return true;
}
