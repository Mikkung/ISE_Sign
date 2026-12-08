"use client";

import { Bell, CalendarDays, ChevronDown, FileClock, FolderOpen, LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, UserRound, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import Link from "@/components/ui/navigation-link";
import { logoutAction } from "@/app/actions/auth";
import { PendingButton } from "./ui/pending-button";
import { isWorkspaceGroupActive, isWorkspaceRouteActive, type WorkspaceItem, type WorkspaceLink } from "@/lib/workspace-navigation";

const icons = { overview: LayoutDashboard, approvals: ShieldCheck, reports: FileClock, calendar: CalendarDays };

function Destination({ link, pathname, onNavigate }: {
  link: WorkspaceLink; pathname: string | null; onNavigate?: () => void;
}) {
  const active = isWorkspaceRouteActive(pathname, link.href);
  const Icon = link.icon ? icons[link.icon] : null;
  return (
    <Link href={link.href} onNavigate={pathname === link.href ? onNavigate : undefined}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-10 items-center gap-3 rounded px-3 py-2 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ise-maroon ${active ? "bg-ise-mist font-semibold text-ise-maroon" : "font-medium text-slate-700 hover:bg-slate-50 hover:text-ise-maroon"}`}>
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {link.label}
    </Link>
  );
}

export function WorkspaceNavigation({ items, onNavigate }: { items: WorkspaceItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Workspace" className="space-y-1 p-3">
      {items.map(item => {
        if ("href" in item) return <Destination key={item.href} link={item} pathname={pathname} onNavigate={onNavigate} />;
        const active = isWorkspaceGroupActive(pathname, item);
        const Icon = item.id === "projects" ? FolderOpen : Settings;
        return (
          <details key={`${item.id}:${active ? pathname : "inactive"}`} open={active} className="group">
            <summary className={`flex min-h-10 cursor-pointer list-none items-center gap-3 rounded px-3 py-2 text-sm font-semibold outline-offset-2 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-ise-maroon [&::-webkit-details-marker]:hidden ${active ? "text-ise-maroon" : "text-slate-700"}`}>
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {item.label}
              <ChevronDown className="ml-auto h-4 w-4 group-open:rotate-180 motion-safe:transition-transform" aria-hidden="true" />
            </summary>
            <div className="ml-5 space-y-1 border-l border-slate-200 pl-2">
              {item.links.map(link => <Destination key={link.href} link={link} pathname={pathname} onNavigate={onNavigate} />)}
            </div>
          </details>
        );
      })}
    </nav>
  );
}

export function MobileWorkspaceNavigation({ items }: { items: WorkspaceItem[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => { dialog.current?.close(); }, [pathname]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) dialog.current?.close();
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return (
    <div className="lg:hidden">
      <button ref={trigger} type="button" aria-label="Open workspace navigation" aria-haspopup="dialog" aria-controls="mobile-workspace"
        onClick={() => dialog.current?.showModal()} className="inline-flex h-10 w-10 items-center justify-center rounded text-ise-maroon hover:bg-ise-mist focus-visible:outline-2 focus-visible:outline-ise-maroon">
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog ref={dialog} id="mobile-workspace" aria-labelledby="mobile-workspace-title"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        onClose={() => { if (trigger.current?.getClientRects().length) trigger.current.focus(); }}
        className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-80 max-w-[85vw] overflow-y-auto bg-white p-0 shadow-xl backdrop:bg-slate-950/40">
        <div className="min-h-full">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 id="mobile-workspace-title" className="font-semibold text-ise-maroon">ISE Workspace</h2>
            <button type="button" aria-label="Close workspace navigation" onClick={() => dialog.current?.close()}
              className="inline-flex h-10 w-10 items-center justify-center rounded text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ise-maroon">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <WorkspaceNavigation items={items} onNavigate={() => dialog.current?.close()} />
        </div>
      </dialog>
    </div>
  );
}

export function NotificationsLink() {
  const active = isWorkspaceRouteActive(usePathname(), "/notifications");
  return (
    <Link href="/notifications" aria-label="Notifications" aria-current={active ? "page" : undefined}
      className={`inline-flex h-10 items-center gap-2 rounded px-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ise-maroon ${active ? "bg-ise-mist text-ise-maroon" : "text-slate-700 hover:bg-ise-mist hover:text-ise-maroon"}`}>
      <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">Notifications</span>
    </Link>
  );
}


export function WorkspaceAccountMenu({ name, role }: { name: string; role: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => { if (menu.current) menu.current.open = false; }, [pathname]);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  return (
    <details ref={menu} onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }} className="relative">
      <summary aria-label="Account menu" className="flex h-10 cursor-pointer list-none items-center gap-2 rounded px-2.5 text-sm font-semibold text-slate-700 hover:bg-ise-mist hover:text-ise-maroon focus-visible:outline-2 focus-visible:outline-ise-maroon [&::-webkit-details-marker]:hidden">
        <UserRound className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="hidden max-w-40 truncate sm:inline">{name}</span>
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
      </summary>
      <div className="absolute right-0 top-full z-10 mt-1 w-64 max-w-[85vw] rounded border border-slate-200 bg-white p-2 shadow-panel">
        <div className="border-b border-slate-200 px-2 py-2">
          <p className="break-words text-sm font-semibold text-slate-950">{name}</p>
          <p className="mt-0.5 text-xs font-medium capitalize text-slate-500">{role}</p>
        </div>
        <form action={logoutAction} className="mt-1">
          <PendingButton pendingLabel="Signing out…" className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm font-semibold text-slate-700 hover:bg-ise-mist hover:text-ise-maroon">
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            Sign Out
          </PendingButton>
        </form>
      </div>
    </details>
  );
}
