import { allowedNavigation } from "@/lib/permissions";
import { requireUser } from "@/lib/auth";
import { AppChrome } from "@/components/app-chrome";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();

  const navItems = allowedNavigation(user.role);

  return <AppChrome
    navItems={navItems}
    name={user.full_name || "Workshop user"}
  >{children}</AppChrome>;
}
