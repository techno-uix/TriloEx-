"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3,
  BriefcaseBusiness,
  ChevronDown,
  ChevronLeft,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings2,
  Users,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { LiveTransactionSync } from "@/components/transactions/live-sync";
import { GlobalSearch } from "@/components/search/global-search";
import { logoutAction } from "@/app/(auth)/login/actions";

const icons = {
  "/dashboard": LayoutDashboard,
  "/business-analytics": BarChart3,
  "/job-cards": BriefcaseBusiness,
  "/expenses": BarChart3,
  "/users": Users,
};

const transactionTabs = [
  { id: "transactions", label: "Transactions", icon: BriefcaseBusiness },
  { id: "stats", label: "Stats", icon: BarChart3 },
  { id: "more", label: "More", icon: Settings2 },
] as const;

export function AppChrome({
  children,
  navItems,
  name,
}: {
  children: React.ReactNode;
  navItems: Array<{ href: string; label: string }>;
  name: string;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("transactions");

  useEffect(() => {
    const readTab = () => {
      const tab = new URLSearchParams(window.location.search).get("tab");
      setActiveTab(transactionTabs.some((item) => item.id === tab) ? tab! : "transactions");
    };
    const timer = window.setTimeout(readTab, 0);
    window.addEventListener("popstate", readTab);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", readTab);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const pageTitle = pathname === "/" || pathname === "/expenses" ? "Transactions"
    : pathname === "/job-cards" ? "Job Cards"
      : pathname === "/business-analytics" ? "Business Analytics"
        : pathname === "/users" ? "Users"
          : "Overview";
  const inTransactions = pathname === "/" || pathname === "/expenses";
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "U";

  return (
    <div className={`app-shell${collapsed ? " app-shell-collapsed" : ""}`}>
      <aside className="app-sidebar">
        <div className="flex items-center justify-between gap-2">
          <Link className="app-brand" href="/">
            <span className="app-brand-mark">T</span>
            <span className="app-brand-copy">Techno <span className="app-brand-muted">All Car Service</span></span>
          </Link>
          <button
            type="button"
            className="app-sidebar-collapse"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((value) => !value)}
          >{collapsed ? <Menu size={17} /> : <ChevronLeft size={17} />}</button>
        </div>
        <div className="app-workspace">
          <span className="app-workspace-dot" />
          <span className="app-sidebar-copy">Workshop operations</span>
        </div>
        <nav aria-label="Workspace navigation">
          <p className="app-nav-label">Workspace</p>
          <div className="app-nav">
            {navItems.map((item) => {
              const Icon = icons[item.href as keyof typeof icons] ?? LayoutDashboard;
              const current = item.href === "/expenses" ? inTransactions : pathname === item.href;
              return <Link key={item.href} href={item.href} className="app-nav-item" aria-current={current ? "page" : undefined} title={collapsed ? item.label : undefined}>
                <Icon size={18} aria-hidden="true" /><span className="app-sidebar-copy">{item.label}</span>
              </Link>;
            })}
          </div>
          <div className="app-transaction-nav" aria-label="Transaction sections">
            {transactionTabs.map(({ id, label, icon: Icon }) => (
              <Link
                key={id}
                href={`/expenses?tab=${id}`}
                className="app-nav-item app-subnav-item"
                aria-current={inTransactions && activeTab === id ? "page" : undefined}
                title={collapsed ? label : undefined}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={18} aria-hidden="true" /><span className="app-sidebar-copy">{label}</span>
              </Link>
            ))}
          </div>
        </nav>
        <div className="app-sidebar-bottom">
          <div className="app-role app-sidebar-copy">Full access</div>
        </div>
      </aside>

      <div className="app-content">
        <header className="app-topbar">
          <div className="app-topbar-heading">
            <p className="app-topbar-kicker">Techno - All Car Service</p>
            <h1 className="app-topbar-title">{pageTitle}</h1>
          </div>
          <div className="app-topbar-actions">
            <GlobalSearch />
            <LiveTransactionSync refreshTransactionsOnly={inTransactions} />
            <div className="app-user-menu">
              <button
                type="button"
                className="app-avatar-button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={`Account menu for ${name}`}
                onClick={() => setMenuOpen((value) => !value)}
              >
                <span className="app-avatar">{initials}</span>
                <span className="app-avatar-name">{name}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {menuOpen && <div role="menu" className="app-user-dropdown">
                <div className="app-user-summary">
                  <strong className="block truncate">{name}</strong>
                  <span className="app-role-badge">Full access</span>
                </div>
                <div className="app-user-theme"><span>Appearance</span><ThemeToggle /></div>
                <form action={logoutAction}>
                  <button role="menuitem" className="app-user-logout" type="submit"><LogOut size={16} />Logout</button>
                </form>
              </div>}
            </div>
          </div>
        </header>
        <main className="app-main">{children}</main>
      </div>
    </div>
  );
}
