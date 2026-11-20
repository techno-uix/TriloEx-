import { z } from "zod";
import { PERMISSIONS } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/types";

export const userPermissionsSchema = z.object(
  Object.fromEntries(PERMISSIONS.map((permission) => [permission, z.boolean()])) as Record<
    (typeof PERMISSIONS)[number],
    z.ZodBoolean
  >,
);

export const createUserSchema = z
  .object({
    full_name: z.string().trim().min(2).max(100),
    email: z.email().trim().toLowerCase(),
    role: z.enum(USER_ROLES),
    temporary_password: z.string().min(12).max(128).optional(),
    send_invite: z.boolean().default(false),
  })
  .refine(
    (input) =>
      input.send_invite
        ? input.temporary_password === undefined
        : input.temporary_password !== undefined,
    { path: ["temporary_password"], message: "Choose a password or send an invite." },
  );

export const updateUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("changeRole"),
    role: z.enum(USER_ROLES),
  }),
  z.object({
    action: z.literal("setDisabled"),
    disabled: z.boolean(),
  }),
  z.object({
    action: z.literal("revokeSessions"),
  }),
  z.object({
    action: z.literal("setPermissions"),
    permissions: userPermissionsSchema,
  }),
]);

export const userIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
