import { requireRole } from "@/lib/auth";
import { UsersPanel } from "@/components/users/users-panel";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; user?: string }>;
}) {
  await requireRole(["MASTER"]);
  const params = await searchParams;

  return <UsersPanel
    initialSearch={params.search ?? ""}
    initialSelectedUserId={params.user ?? null}
  />;
}
