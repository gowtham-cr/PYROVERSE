import { ArrowRight, CheckCircle2, Factory, FlaskConical, GraduationCap, LogOut, UserCircle2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/Fields";
import { PageHeader, Panel } from "../../components/ui/Panel";
import { MODE_INFO, USER_MODES, type UserMode, useUserMode } from "../../stores/userMode";

const ROLE_ICON: Record<UserMode, typeof GraduationCap> = {
  student: GraduationCap,
  researcher: FlaskConical,
  engineer: Factory,
};

export function RoleSelectPage() {
  const { mode, profile, signIn, signOut } = useUserMode();
  const navigate = useNavigate();

  const [name, setName] = useState(profile.name);
  const [organization, setOrganization] = useState(profile.organization);
  const [selectedRole, setSelectedRole] = useState<UserMode>(mode);

  const handleEnter = () => {
    signIn(name, organization, selectedRole);
    navigate("/");
  };

  return (
    <div className="min-h-screen bg-canvas px-6 py-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <PageHeader
        code="SYS-ROLE"
        title="Workspace sign-in & role selection"
        description="Choose the PYROVERSE workspace tailored to your role. All three roles share the exact same verified M0–M8 engineering models, database records, and simulation history—only the dashboard, guidance, and workflow emphasis adapt."
        actions={
          profile.signedIn ? (
            <Button size="sm" variant="secondary" icon={<LogOut className="size-3.5" />} onClick={signOut}>
              Sign out ({profile.name})
            </Button>
          ) : undefined
        }
      />

      <Panel code="AUTH-01" title="1. Session identity (local workspace profile)">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
          <TextField
            label="Full name"
            value={name}
            onChange={setName}
            placeholder="e.g. Dr. Priya Sharma"
            hint="Shown on your workspace header and exported report metadata"
          />
          <TextField
            label="Institution or company (optional)"
            value={organization}
            onChange={setOrganization}
            placeholder="e.g. Energy Systems Lab / Process Engineering Group"
          />
          <div className="flex items-center gap-2 pb-1 text-[12px] text-text-secondary">
            <UserCircle2 className="size-4 text-accent" aria-hidden />
            <span>{profile.signedIn ? `Signed in as ${profile.name}` : "Local session profile"}</span>
          </div>
        </div>
      </Panel>

      <Panel code="ROLE-01" title="2. Select your PYROVERSE role">
        <div className="grid gap-4 lg:grid-cols-3" role="radiogroup" aria-label="Workspace role selection">
          {USER_MODES.map((r) => {
            const info = MODE_INFO[r];
            const Icon = ROLE_ICON[r];
            const active = selectedRole === r;
            return (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedRole(r)}
                className={`flex flex-col justify-between gap-4 rounded-md border p-4 text-left transition-all ${
                  active
                    ? "border-accent bg-accent/10 shadow-[0_0_20px_-8px_var(--color-accent)]"
                    : "border-border bg-inset/60 hover:border-border-strong hover:bg-raised/40"
                }`}
              >
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-text-primary">
                      <Icon className={`size-4 ${active ? "text-accent" : "text-text-secondary"}`} aria-hidden />
                      {info.label}
                    </span>
                    {active && <Badge tone="accent">Selected</Badge>}
                  </div>
                  <p className="text-[12px] leading-relaxed text-text-secondary">{info.tagline}</p>
                  <ul className="mt-1 flex flex-col gap-1.5 text-[11.5px] text-text-secondary">
                    {info.capabilities.map((cap) => (
                      <li key={cap} className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-accent-2" aria-hidden />
                        <span>{cap}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="border-t border-border/60 pt-2 text-[11px] text-text-secondary">
                  Shared engine: M0–M8 verified physics &amp; ML baselines
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-[12px] text-text-secondary">
            You can switch between Student, Researcher, and Engineer views anytime from the top bar without losing runs or data.
          </p>
          <Button variant="primary" icon={<ArrowRight className="size-3.5" />} onClick={handleEnter}>
            Enter {MODE_INFO[selectedRole].workspaceTitle}
          </Button>
        </div>
      </Panel>
      </div>
    </div>
  );
}
