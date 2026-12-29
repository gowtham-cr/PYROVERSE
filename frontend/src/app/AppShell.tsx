import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Menu, UserCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { api } from "../api/client";
import { Dot } from "../components/ui/Badge";
import { ModuleStatusBadge } from "../components/StatusBadge";
import { rovingKeyDown } from "../components/ui/roving";
import { MODE_INFO, USER_MODES, useUserMode } from "../stores/userMode";
import { GROUPS, MODULES, moduleFor } from "./modules";

function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-4">
      <svg viewBox="0 0 32 32" className="size-7 drop-shadow-[0_0_8px_var(--color-accent)]" aria-hidden>
        <rect x="1" y="1" width="30" height="30" rx="5" fill="var(--color-accent)" fillOpacity=".08" stroke="var(--color-accent)" strokeOpacity=".55" />
        <path d="M16 6c3 5 7 7 7 13a7 7 0 0 1-14 0c0-3 1.5-5 3-6.5.3 2.5 1.6 3.8 3 4.5C14.5 13 15 9.5 16 6z" fill="var(--color-accent)" />
        <path d="M16 16c1.6 2.4 3 3.6 3 6a3 3 0 0 1-6 0c0-1.6.8-2.6 1.6-3.4.2 1 .7 1.6 1.4 1.9z" fill="var(--color-accent-2)" />
      </svg>
      <div>
        <div className="text-[15px] leading-none font-semibold tracking-[0.22em]">
          PYRO<span className="text-accent">VERSE</span>
        </div>
        <div className="label mt-1 !text-[10.5px] !font-normal">Thermochemical conversion</div>
      </div>
    </div>
  );
}

/** Fixed column from md up; below that a drawer opened from the top bar, so pages keep the full width of a phone. */
function Sidebar({ open }: { open: boolean }) {
  const mode = useUserMode((s) => s.mode);
  const rolePaths = new Set(MODE_INFO[mode].primaryPaths);
  return (
    <nav
      id="module-nav"
      aria-label="Modules"
      className={`no-print relative flex w-[232px] shrink-0 flex-col border-r border-accent/15 bg-base bg-linear-to-b from-panel via-panel/95 to-base shadow-[inset_-1px_0_0_rgb(186_220_255/0.04)] max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 ${open ? "" : "max-md:hidden"}`}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(260px_160px_at_20%_0%,color-mix(in_srgb,var(--color-accent)_14%,transparent),transparent)]" />
      <div className="relative flex h-14 items-center border-b border-accent/15">
        <Logo />
      </div>
      <div className="relative flex-1 overflow-y-auto py-3">
        {GROUPS.map((g) => (
          <div key={g} className="mb-3">
            <div className="label px-4 pb-1.5 !text-[11px] !text-text-secondary/80">{g}</div>
            <ul>
              {MODULES.filter((m) => m.group === g).map(({ path, label, icon: Icon, status, code }) => (
                <li key={path}>
                  <NavLink
                    to={path}
                    end={path === "/"}
                    className={({ isActive }) =>
                      `group relative mx-2 flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors duration-(--duration-fast) ${
                        isActive
                          ? "bg-linear-to-r from-accent/20 via-accent/8 to-transparent text-text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_22%,transparent)]"
                          : "text-text-secondary hover:bg-raised/60 hover:text-text-primary"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span aria-hidden className="absolute inset-y-1.5 -left-2 w-0.5 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" />}
                        <Icon aria-hidden className={`size-[15px] ${isActive ? "text-accent drop-shadow-[0_0_6px_var(--color-accent)]" : ""}`} strokeWidth={1.75} />
                        <span className="flex-1 truncate">{label}</span>
                        {rolePaths.has(path) && path !== "/" && (
                          <span
                            title={`Primary module for ${MODE_INFO[mode].label} role`}
                            className="size-1.5 rounded-full bg-accent-2/70"
                            aria-hidden
                          />
                        )}
                        <span
                          title={status === "live" ? "Live" : status === "partial" ? "Model pending" : "Planned"}
                          className={`num text-[9px] ${status === "live" ? "text-accent" : status === "partial" ? "text-warn" : "text-text-secondary/60"}`}
                        >
                          {status === "live" ? "●" : status === "partial" ? "◐" : "○"}
                        </span>
                        <span className="sr-only">{code}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="relative border-t border-accent/15 px-4 py-3 text-[11px] leading-relaxed text-text-secondary">
        <div className="label !text-[11px]">Legend</div>
        <div className="mt-1 flex flex-wrap gap-x-3">
          <span><span className="text-accent">●</span> Live</span>
          <span><span className="text-warn">◐</span> Model pending</span>
          <span><span className="text-text-secondary/60">○</span> Planned</span>
        </div>
      </div>
    </nav>
  );
}

function TopBar({ navOpen, onToggleNav }: { navOpen: boolean; onToggleNav: () => void }) {
  const { mode, profile, setMode } = useUserMode();
  const loc = useLocation();
  const mod = moduleFor(loc.pathname);
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 15_000, retry: false });
  const apiTone = health.isPending ? "loading" : health.isError ? "error" : health.data.status === "ok" ? "ok" : "warn";

  return (
    <header className="no-print relative flex h-14 shrink-0 items-center gap-4 border-b border-accent/15 bg-panel/70 px-5 backdrop-blur max-md:gap-2 max-md:px-3">
      <button
        type="button"
        aria-label="Module navigation"
        aria-expanded={navOpen}
        aria-controls="module-nav"
        onClick={onToggleNav}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border-strong/50 bg-inset/70 text-text-secondary md:hidden"
      >
        {navOpen ? <X aria-hidden className="size-4" /> : <Menu aria-hidden className="size-4" />}
      </button>
      {/* The breadcrumb gives way to the controls on the right: it clips and truncates instead of running under
          them, and the "Workspace › role" part (the role switcher already shows the role) appears from xl up. */}
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap text-[12px]">
        <span className="label hidden xl:inline">Workspace</span>
        <ChevronRight aria-hidden className="hidden size-3 shrink-0 text-text-secondary xl:block" />
        <span className="label hidden !text-text-primary xl:inline">{MODE_INFO[mode].label}</span>
        {mod && (
          <>
            <ChevronRight aria-hidden className="hidden size-3 shrink-0 text-text-secondary xl:block" />
            <span className="num shrink-0 text-[11px] text-accent">{mod.code}</span>
            <span className="min-w-0 truncate text-text-primary">{mod.label}</span>
            <span className="hidden shrink-0 lg:inline-flex">
              <ModuleStatusBadge status={mod.status} milestone={mod.milestone} />
            </span>
          </>
        )}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3 max-md:gap-1.5">
        <div className="flex items-center gap-2">
          <span id="mode-label" className="label sr-only xl:not-sr-only">
            Role
          </span>
          <div role="radiogroup" aria-labelledby="mode-label" className="flex rounded-md border border-border-strong/50 bg-inset/80 p-0.5">
            {USER_MODES.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                tabIndex={mode === m ? 0 : -1}
                title={MODE_INFO[m].description}
                onClick={() => setMode(m)}
                onKeyDown={(e) => rovingKeyDown(e, USER_MODES.map((value) => ({ value })), mode, setMode, "radio")}
                className={`h-6 rounded-xs px-2.5 text-[11.5px] font-medium transition-colors duration-(--duration-fast) active:translate-y-px ${
                  mode === m ? "bg-accent text-text-on-accent shadow-[0_0_12px_-3px_var(--color-accent)]" : "text-text-secondary hover:text-text-primary"
                }`}
              >
                {MODE_INFO[m].label}
              </button>
            ))}
          </div>
        </div>
        <Link
          to="/role"
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong/50 bg-inset/70 px-2.5 text-[11.5px] text-text-secondary transition-colors hover:border-accent-2 hover:text-accent-2"
          title="Sign in or switch workspace role"
          aria-label={profile.signedIn ? `${profile.name}: sign in or switch role` : "Sign in / Role"}
        >
          <UserCircle2 className="size-3.5 text-accent" aria-hidden />
          <span className="hidden max-w-[120px] truncate lg:block">{profile.signedIn ? profile.name : "Sign in / Role"}</span>
        </Link>
        <div className="flex h-7 items-center gap-2 rounded-md border border-border-strong/40 bg-inset/60 px-2.5" title="Backend API">
          <Dot tone={apiTone} />
          <span className="label sr-only !text-[11px] md:not-sr-only">
            API {health.isPending ? "…" : health.isError ? "offline" : health.data.status}
          </span>
        </div>
      </div>
    </header>
  );
}

function StatusBar() {
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 15_000, retry: false });
  const active = useQuery({ queryKey: ["jobs", "active"], queryFn: () => api.jobs("active"), refetchInterval: 5_000, retry: false });
  const h = health.data;
  const item = (label: string, ok: boolean | undefined) => (
    <span className="flex items-center gap-1.5">
      <Dot tone={ok === undefined ? "loading" : ok ? "ok" : "error"} />
      {label}
    </span>
  );
  return (
    <footer className="no-print num flex h-7 shrink-0 items-center gap-5 overflow-hidden border-t whitespace-nowrap border-accent/15 bg-panel/85 px-5 text-[10.5px] text-text-secondary">
      {health.isError ? (
        <span className="flex items-center gap-1.5 text-error">
          <Dot tone="error" /> Backend unreachable — start it with docker compose up
        </span>
      ) : (
        <>
          {item("API", h ? true : undefined)}
          {item("Database", h ? h.components.database?.status === "ok" : undefined)}
          {item("Job queue", h ? h.components.queue?.status === "ok" : undefined)}
        </>
      )}
      {active.data && active.data.length > 0 && (
        <NavLink to="/history" className="flex items-center gap-1.5 text-accent-2 hover:underline">
          <Dot tone="cyan" /> {active.data.length} job{active.data.length === 1 ? "" : "s"} running
        </NavLink>
      )}
      <span className="ml-auto max-md:hidden">
        {h ? `api ${h.api_version} · sim ${h.sim_version} · code ${h.code_version} · ${h.environment}` : "—"}
      </span>
      <span className="max-md:hidden">SI units · compositions in wt%</span>
    </footer>
  );
}

export function AppShell() {
  const [navOpen, setNavOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setNavOpen(false), [pathname]);
  return (
    <div className="flex h-screen overflow-hidden bg-base text-text-primary">
      <Sidebar open={navOpen} />
      {navOpen && <div aria-hidden className="fixed inset-0 z-30 bg-base/70 md:hidden" onClick={() => setNavOpen(false)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar navOpen={navOpen} onToggleNav={() => setNavOpen((o) => !o)} />
        <main className="atmosphere relative isolate flex-1 overflow-y-auto">
          <div className="tech-grid pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative mx-auto max-w-[1480px] px-6 py-6 max-md:px-4">
            <Outlet />
          </div>
        </main>
        <StatusBar />
      </div>
    </div>
  );
}
