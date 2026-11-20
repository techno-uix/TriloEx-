"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createUserSchema } from "@/lib/users/validation";

type ManagedUser = {
  id: string;
  full_name: string;
  email: string;
  phone_number?: string;
  disabled: boolean;
  created_at: string | null;
  last_sign_in: string | null;
};

type AdminActivity = {
  id: string;
  action: string;
  actorUid: string;
  targetUid: string;
  timestamp: string;
};

type AddUserValues = z.input<typeof createUserSchema>;

function displayDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Never";
}

function generateStrongPassword() {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*+-_";
  const randomValues = crypto.getRandomValues(new Uint32Array(24));
  return Array.from(randomValues, (value) => alphabet[value % alphabet.length]).join("");
}

function errorMessage(payload: unknown, fallback: string) {
  return typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
    ? payload.error
    : fallback;
}

export function UsersPanel({
  initialSearch = "",
  initialSelectedUserId = null,
}: {
  initialSearch?: string;
  initialSelectedUserId?: string | null;
}) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [activity, setActivity] = useState<AdminActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialSelectedUserId);
  const [search, setSearch] = useState(initialSearch);
  const [saving, setSaving] = useState(false);
  const [resetLink, setResetLink] = useState("");
  const [resetCooldownMessage, setResetCooldownMessage] = useState("");
  const form = useForm<AddUserValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      full_name: "",
      email: "",
      role: "USER",
      send_invite: false,
      temporary_password: "",
    },
  });

  useEffect(() => {
    let active = true;
    fetch("/api/users", { cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json()) as {
          data?: ManagedUser[];
          recentAdminActivity?: AdminActivity[];
          error?: string;
        };
        if (!response.ok) throw new Error(payload.error || "Unable to load users.");
        if (active) {
          setUsers(payload.data ?? []);
          setActivity(payload.recentAdminActivity ?? []);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          toast.error(error instanceof Error ? error.message : "Could not load users.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !query ||
        user.full_name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query) ||
        (user.phone_number ?? "").toLowerCase().includes(query);
      return matchesSearch;
    });
  }, [users, search]);

  const selectedUser =
    users.find((user) => user.id === selectedUserId) ?? null;
  const selectedActivity = selectedUser
    ? activity.filter((event) => event.targetUid === selectedUser.id).slice(0, 8)
    : [];
  const isSendingInvite = useWatch({
    control: form.control,
    name: "send_invite",
  });

  function closeAddDialog() {
    setShowAdd(false);
    form.reset({
      full_name: "",
      email: "",
      role: "USER",
      send_invite: false,
      temporary_password: "",
    });
  }

  async function createUser(values: AddUserValues) {
    setSaving(true);
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const payload = (await response.json()) as {
        error?: string;
        resetLink?: string | null;
        emailSent?: boolean;
        notice?: string;
        recentAdminActivity?: AdminActivity[];
        user?: {
          id: string;
          full_name: string;
          email: string;
          disabled?: boolean;
          created_at?: string | null;
          last_sign_in?: string | null;
        };
      };
      if (!response.ok) throw new Error(payload.error || "Could not create user.");

      if (payload.user) {
        const created = payload.user;
        setUsers((current) => [{
          id: created.id,
          full_name: created.full_name,
          email: created.email,
          disabled: created.disabled ?? false,
          created_at: created.created_at ?? null,
          last_sign_in: created.last_sign_in ?? null,
        }, ...current.filter((user) => user.id !== created.id)]);
      }
      if (payload.recentAdminActivity?.length) {
        setActivity((current) => [
          ...payload.recentAdminActivity!,
          ...current.filter((event) =>
            !payload.recentAdminActivity!.some((next) => next.id === event.id),
          ),
        ].slice(0, 30));
      }
      closeAddDialog();
      if (payload.resetLink) setResetLink(payload.resetLink);
      if (payload.notice || (values.send_invite && !payload.emailSent && !payload.resetLink)) {
        toast.error(payload.notice || "User created, but the invitation could not be sent.");
      } else {
        toast.success("User created.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create user.");
    } finally {
      setSaving(false);
    }
  }

  async function updateUser(
    user: ManagedUser,
    action: "setDisabled" | "revokeSessions",
    value?: boolean,
  ) {
    if (action === "setDisabled") {
      const change = value === true ? "Disable" : "Enable";
      if (!window.confirm(`${change} access for ${user.full_name || user.email}?`)) return;
    }
    if (action === "revokeSessions") {
      if (!window.confirm(`Sign out all active sessions for ${user.full_name || user.email}?`)) return;
    }

    const body = action === "setDisabled"
      ? { action, disabled: value }
      : { action };
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json() as { error?: string; activity?: AdminActivity };
      if (!response.ok) throw new Error(errorMessage(payload, "Could not update user."));
      if (action === "setDisabled") {
        setUsers((current) => current.map((item) =>
          item.id === user.id ? { ...item, disabled: value === true } : item,
        ));
      }
      if (payload.activity) {
        setActivity((current) => [
          payload.activity!,
          ...current.filter((event) => event.id !== payload.activity!.id),
        ].slice(0, 30));
      }
      toast.success(
        action === "revokeSessions" ? "Sessions revoked." : "User updated.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update user.");
    }
  }

  async function sendPasswordReset(user: ManagedUser) {
    setResetCooldownMessage("");
    try {
      const response = await fetch(
        `/api/users/${encodeURIComponent(user.id)}/password-reset`,
        { method: "POST" },
      );
      const payload = (await response.json()) as {
        error?: string;
        emailSent?: boolean;
        resetLink?: string | null;
      };
      if (response.status === 429) {
        const message = payload.error || "A reset was already requested recently. Try again later.";
        setResetCooldownMessage(message);
        toast.error(message);
        return;
      }
      if (!response.ok) throw new Error(payload.error || "Could not send password reset.");
      if (payload.resetLink) {
        setResetLink(payload.resetLink);
        toast.info("Email delivery failed. Copy this one-time reset link.");
      } else if (payload.emailSent) {
        toast.success("Password reset email sent.");
      } else {
        toast.error("Password reset email could not be delivered.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send password reset.");
    }
  }

  async function copyResetLink() {
    try {
      await navigator.clipboard.writeText(resetLink);
      toast.success("Reset link copied.");
    } catch {
      toast.error("Could not copy the reset link. Select and copy it manually.");
    }
  }

  function openUserDrawer(user: ManagedUser) {
    setSelectedUserId(user.id);
    setResetCooldownMessage("");
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-xs uppercase tracking-[0.16em] text-app-muted">
            Access control
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">User management</h1>
          <p className="mt-2 text-sm text-app-muted">
            Manage accounts. Every signed-in account has the same access.
          </p>
        </div>
        <Button type="button" onClick={() => setShowAdd(true)}>Add user</Button>
      </header>

      {resetLink ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Email delivery is unavailable</p>
              <p className="my-2 text-sm text-app-muted">
                Copy this reset URL now. It is shown only once and is not stored.
              </p>
              <Input aria-label="One-time password reset link" readOnly value={resetLink} />
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => void copyResetLink()}>
                Copy link
              </Button>
              <Button type="button" variant="ghost" onClick={() => setResetLink("")}>
                Dismiss
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <Input
            aria-label="Search users"
            className="sm:max-w-sm"
            placeholder="Search name or email"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[850px] w-full text-left text-sm">
            <thead className="text-app-muted">
              <tr>
                <th className="p-3 font-medium">Name</th>
                <th className="p-3 font-medium">Email</th>
                <th className="p-3 font-medium">Access</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Last sign-in</th>
                <th className="p-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 5 }, (_, index) => (
                  <tr key={index} aria-hidden="true" className="border-t border-app-border/70">
                    <td className="p-3" colSpan={6}>
                      <div className="h-5 animate-pulse rounded bg-app-border/60" />
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td className="p-8 text-center text-app-muted" colSpan={6}>
                    {users.length ? "No users match these filters." : "No users found. Add your first team member."}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.id} className="border-t border-app-border/70">
                    <td className="p-3 font-medium">{user.full_name || "Unnamed user"}</td>
                    <td className="p-3">{user.email || "—"}</td>
                    <td className="p-3">
                      <span className="rounded-full border border-app-border px-2.5 py-1 text-xs font-semibold">
                        Full access
                      </span>
                    </td>
                    <td className="p-3">
                      <span className={user.disabled ? "text-orange-500" : "text-emerald-500"}>
                        {user.disabled ? "Disabled" : "Active"}
                      </span>
                    </td>
                    <td className="p-3 text-app-muted">{displayDate(user.last_sign_in)}</td>
                    <td className="p-3">
                      <details className="relative">
                        <summary className="glass inline-flex cursor-pointer list-none rounded-md px-3 py-2 font-medium focus-ring">
                          Actions
                        </summary>
                        <div className="glass-strong absolute right-0 z-10 mt-1 min-w-44 rounded-lg border p-1 shadow-xl">
                          <button
                            type="button"
                            className="block w-full rounded px-3 py-2 text-left hover:bg-app-border/40"
                            onClick={() => openUserDrawer(user)}
                          >
                            Edit access
                          </button>
                        </div>
                      </details>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {showAdd ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <section
            aria-labelledby="add-user-title"
            aria-modal="true"
            className="glass-strong max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border p-6 shadow-2xl"
            role="dialog"
          >
            <div className="mb-5 flex items-center justify-between gap-4">
              <h2 id="add-user-title" className="text-lg font-semibold">Add user</h2>
              <Button type="button" variant="ghost" onClick={closeAddDialog}>Close</Button>
            </div>
            <form className="space-y-4" onSubmit={form.handleSubmit(createUser)}>
              <label className="block space-y-1">
                <span className="text-sm">Full name</span>
                <Input autoComplete="name" {...form.register("full_name")} />
                {form.formState.errors.full_name ? (
                  <span className="text-xs text-red-500">{form.formState.errors.full_name.message}</span>
                ) : null}
              </label>
              <label className="block space-y-1">
                <span className="text-sm">Email</span>
                <Input type="email" autoComplete="email" {...form.register("email")} />
                {form.formState.errors.email ? (
                  <span className="text-xs text-red-500">{form.formState.errors.email.message}</span>
                ) : null}
              </label>
              <input type="hidden" {...form.register("role")} />
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-emerald-500"
                  checked={Boolean(isSendingInvite)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    form.setValue("send_invite", checked);
                    form.setValue("temporary_password", checked ? undefined : "");
                  }}
                />
                Send invite/reset email instead of setting a temporary password
              </label>
              {!isSendingInvite ? (
                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-sm">Temporary password</span>
                    <Input
                      type="text"
                      autoComplete="new-password"
                      {...form.register("temporary_password")}
                    />
                    {form.formState.errors.temporary_password ? (
                      <span className="text-xs text-red-500">
                        {form.formState.errors.temporary_password.message}
                      </span>
                    ) : null}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => form.setValue("temporary_password", generateStrongPassword())}
                  >
                    Generate strong password
                  </Button>
                </div>
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={closeAddDialog}>Cancel</Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Creating…" : "Create user"}
                </Button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {selectedUser ? (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-950/60"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedUserId(null);
          }}
        >
          <aside
            aria-labelledby="edit-access-title"
            aria-modal="true"
            className="glass-strong h-full w-full max-w-xl overflow-y-auto border-l p-5 shadow-2xl sm:p-7"
            role="dialog"
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-widest text-app-muted">User access</p>
                <h2 id="edit-access-title" className="mt-1 text-xl font-semibold">
                  {selectedUser.full_name || selectedUser.email}
                </h2>
                <p className="mt-1 text-sm text-app-muted">{selectedUser.email}</p>
              </div>
              <Button type="button" variant="ghost" onClick={() => setSelectedUserId(null)}>
                Close
              </Button>
            </div>

            <div className="space-y-6">
              <section className="rounded-lg border border-app-border/70 p-3">
                <h3 className="font-semibold">Access</h3>
                <p className="mt-1 text-sm text-app-muted">
                  Every active account has the same access to transactions, job cards, analytics, and user management.
                </p>
              </section>

              <section className="space-y-3">
                <h3 className="font-semibold">Account security</h3>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant={selectedUser.disabled ? "primary" : "danger"}
                    onClick={() =>
                      void updateUser(selectedUser, "setDisabled", !selectedUser.disabled)
                    }
                  >
                    {selectedUser.disabled ? "Enable account" : "Disable account"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void updateUser(selectedUser, "revokeSessions")}
                  >
                    Revoke sessions
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void sendPasswordReset(selectedUser)}
                  >
                    Send password reset
                  </Button>
                </div>
                {resetCooldownMessage ? (
                  <p role="status" className="text-sm text-orange-500">
                    {resetCooldownMessage}
                  </p>
                ) : null}
              </section>

              <section className="space-y-3">
                <div>
                  <h3 className="font-semibold">Recent admin activity</h3>
                  <p className="mt-1 text-xs text-app-muted">Latest recorded changes for this account.</p>
                </div>
                {selectedActivity.length ? (
                  <ul className="space-y-2">
                    {selectedActivity.map((event) => (
                      <li key={event.id} className="rounded-lg border border-app-border/70 p-3">
                        <p className="text-sm font-medium">{event.action.replaceAll("_", " ")}</p>
                        <p className="mt-1 text-xs text-app-muted">
                          {displayDate(event.timestamp)} · Actor {event.actorUid || "unknown"}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-app-border/70 p-3 text-sm text-app-muted">
                    No recent admin activity.
                  </p>
                )}
              </section>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
