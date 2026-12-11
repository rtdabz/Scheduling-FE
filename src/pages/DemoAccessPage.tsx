import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  ClipboardList,
  GraduationCap,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react';
import { isAxiosError } from 'axios';
import { useNavigate } from 'react-router-dom';
import logo from '../assets/logo.jpg';
import BackToLandingLink from '../components/layout/BackToLandingLink';
import CampusSignInBackdrop from '../components/layout/CampusSignInBackdrop';
import api from '../lib/api';
import { storeSignInSession, type SignInResponse } from '../lib/authSession';
import {
  DEMO_SESSION_PATH,
  DEMO_WORKSPACES_PATH,
  PRIMARY_LOGIN_URL,
} from '../lib/demoAccess';
import { ROLE_LABELS, dashboardPathForRole, isAccountRole, type AccountRole } from '../lib/roles';

interface DemoAccount {
  id: number;
  role: AccountRole;
  department_id: number | null;
  program: { id?: number; code: string; name: string; major?: string } | null;
}

interface DemoDepartment {
  id: number;
  code: string;
  name: string;
  curriculum: { name: string; code: string } | null;
  curricula?: { name: string; code: string; program_id: number | null; sections_by_year: [number, number, number, number] }[];
  active_curricula: number;
  sections_by_year: [number, number, number, number];
  room_counts: { lecture: number; laboratory: number };
}

interface DemoDirectory {
  accounts: DemoAccount[];
  departments: DemoDepartment[];
  shared_rooms: number;
  semester: { academic_year: string; semester: '1st' | '2nd' | 'summer' } | null;
}

const ROLES: ReadonlyArray<{
  role: AccountRole;
  description: string;
  icon: typeof ClipboardList;
}> = [
  { role: 'secretary', description: 'Schedules & room requests', icon: ClipboardList },
  { role: 'program_head', description: 'Program loads & timetables', icon: CalendarDays },
  { role: 'dean', description: 'Department schedule review', icon: GraduationCap },
  { role: 'director', description: 'Department office scheduling', icon: Building2 },
  { role: 'vpaa', description: 'Campus-wide approvals', icon: ShieldCheck },
];

const YEARS = ['1st', '2nd', '3rd', '4th'] as const;
const TERMS: Record<'1st' | '2nd' | 'summer', string> = {
  '1st': 'First semester',
  '2nd': 'Second semester',
  summer: 'Summer',
};

const SELECT_CLASS =
  'mt-1 w-full min-w-0 rounded-lg border border-[#E2D9D0] bg-white px-2.5 py-2 text-xs font-medium text-[#1A1410] transition-colors focus-visible:outline-2 focus-visible:outline-[#5A1220] disabled:opacity-60 sm:text-sm';

const CARD_SHADOW_STYLE = {
  boxShadow: '0 12px 32px -8px rgba(26, 20, 16, 0.08), 0 2px 6px -1px rgba(26, 20, 16, 0.04)',
} as const;

const errorMessage = (cause: unknown, fallback: string) =>
  isAxiosError<{ message?: string }>(cause) ? cause.response?.data?.message || fallback : fallback;

function DemoSnapshot({
  directory,
  department,
  program,
}: {
  directory: DemoDirectory;
  department?: DemoDepartment;
  program: DemoAccount['program'];
}) {
  const scope = department ? [department] : directory.departments;
  const classrooms = scope.reduce((count, item) => count + item.room_counts.lecture, 0);
  const labs = scope.reduce((count, item) => count + item.room_counts.laboratory, 0);
  const totalRooms = classrooms + labs + directory.shared_rooms;
  const curricula = department?.curricula;
  const selectedCurriculum = program && (
    curricula?.find((entry) => entry.program_id === program.id) ??
    curricula?.find((entry) => entry.program_id === null)
  );

  const curriculumLabel = department
    ? selectedCurriculum?.name || department.curriculum?.name ||
      (department.active_curricula > 1 ? `${department.active_curricula} active curricula` : 'No active curriculum')
    : (() => {
        const active = scope.filter((item) => item.active_curricula > 0);
        if (!active.length) return 'No active curricula';
        if (active.length === 1) return `${active[0].code} · ${active[0].curriculum?.name ?? 'Active'}`;
        return `${active.length} departments with active curricula`;
      })();

  return (
    <section
      aria-labelledby="demo-snapshot-heading"
      className="mt-4 rounded-xl border border-[#EAE3DC] bg-[#FAF8F5] px-3.5 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id="demo-snapshot-heading" className="text-xs font-bold uppercase tracking-wider text-[#7A6E67]">
          Demo environment
        </h3>
        {directory.semester && (
          <p className="text-xs font-medium text-[#5A1220]">
            {TERMS[directory.semester.semester]} · {directory.semester.academic_year}
          </p>
        )}
      </div>

      <dl className="mt-2.5 grid grid-cols-1 gap-2.5 border-t border-[#EAE3DC] pt-2.5 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-[11px] font-semibold text-[#7A6E67]">
            {department ? 'Active curriculum' : 'Active curricula'}
          </dt>
          <dd className="mt-0.5 truncate text-xs font-semibold text-[#1A1410]" title={curriculumLabel}>
            {curriculumLabel}
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="text-[11px] font-semibold text-[#7A6E67]">Available seeded rooms</dt>
          <dd className="mt-0.5 text-xs font-semibold text-[#1A1410]">
            {totalRooms} rooms{' '}
            <span className="font-normal text-[#7A6E67]">
              ({classrooms} lec · {labs} lab · {directory.shared_rooms} shared)
            </span>
          </dd>
        </div>

        <div className="sm:col-span-2">
          <dt className="text-[11px] font-semibold text-[#7A6E67]">Demo sections per year level</dt>
          <dd className="mt-1 flex flex-wrap gap-1.5">
            {YEARS.map((label, index) => {
              const count = selectedCurriculum?.sections_by_year[index] ?? scope.reduce((sum, item) => sum + item.sections_by_year[index], 0);
              return (
                <span
                  key={label}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E2D9D0] bg-white px-2 py-0.5 text-xs text-[#7A6E67]"
                >
                  <span>{label}</span>
                  <span className="font-bold text-[#5A1220]">{count}</span>
                </span>
              );
            })}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export default function DemoAccessPage() {
  const navigate = useNavigate();
  const [directory, setDirectory] = useState<DemoDirectory | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);
  const [accessError, setAccessError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void api
      .get<DemoDirectory>(DEMO_WORKSPACES_PATH, { signal: controller.signal })
      .then(({ data }) => {
        if (!Array.isArray(data?.accounts) || !Array.isArray(data.departments)) {
          throw new Error('Invalid demo workspace response');
        }
        setDirectory(data);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setLoadError(errorMessage(cause, 'Could not load the demo workspaces.'));
        }
      });
    return () => controller.abort();
  }, [reload]);

  const accounts = directory?.accounts ?? [];
  const selected =
    accounts.find((account) => account.id === selectedId) ??
    accounts.find((account) => account.role === 'secretary') ??
    accounts[0];
  const availableRoles = ROLES.filter(({ role }) => accounts.some((account) => account.role === role));
  const roleDescription = availableRoles.find(({ role }) => role === selected?.role)?.description;
  const department = directory?.departments.find((item) => item.id === selected?.department_id);
  const roleAccounts = accounts.filter((account) => account.role === selected?.role);
  const departmentOptions =
    directory?.departments.filter((item) =>
      roleAccounts.some((account) => account.department_id === item.id)
    ) ?? [];
  const accountOptions = roleAccounts.filter(
    (account) => account.department_id === selected?.department_id
  );

  function demoAccountLabel(account: DemoAccount) {
    const role = ROLE_LABELS[account.role];
    const scope = account.role !== 'vpaa' && department ? ` (${department.name})` : '';
    const matchingAccounts = accountOptions.filter(
      (option) => option.program?.code === account.program?.code && option.program?.major === account.program?.major,
    );
    const suffix = matchingAccounts.length > 1 ? ` #${account.id}` : '';
    return `DEMO ${role}${scope}${suffix}`;
  }

  function selectAccount(account?: DemoAccount) {
    if (account) setSelectedId(account.id);
    setAccessError('');
  }

  function selectRole(role: string) {
    if (role !== selected?.role) selectAccount(accounts.find((account) => account.role === role));
  }

  async function openWorkspace() {
    if (!selected || opening) return;
    setOpening(true);
    setAccessError('');
    try {
      const { data } = await api.post<SignInResponse>(DEMO_SESSION_PATH, {
        account_id: selected.id,
      });
      if (typeof data?.token !== 'string' || !data.token || !isAccountRole(data.user?.role ?? '')) {
        throw new Error('Invalid demo sign-in response');
      }
      storeSignInSession(data);
      navigate(dashboardPathForRole(data.user.role), { replace: true });
    } catch (cause) {
      setAccessError(errorMessage(cause, 'Unable to open the demo workspace. Please try again.'));
    } finally {
      setOpening(false);
    }
  }

  return (
    <main className="demo-access relative isolate grid min-h-dvh grid-cols-1 place-items-center px-4 pb-6 pt-20 sm:px-6 sm:pb-10">
      <CampusSignInBackdrop className="-z-10" />
      <BackToLandingLink />
      <section
        aria-labelledby="demo-title"
        style={CARD_SHADOW_STYLE}
        className="w-full max-w-[580px] rounded-2xl border border-[#E2D9D0] bg-white px-5 py-6 sm:px-8 sm:py-7"
      >
        {/* Header: Logo, branding, description, segmented nav */}
        <header className="text-center">
          <div className="inline-flex items-center justify-center gap-3">
            <img
              src={logo}
              alt="Tagoloan Community College logo"
              className="h-11 w-11 shrink-0 rounded-full border border-[#E2D9D0] object-contain"
            />
            <div className="border-l border-[#E2D9D0] pl-3 text-left">
              <div className="flex items-center gap-2">
                <span className="text-xl font-bold tracking-tight text-[#5A1220]">TCCSched</span>
                <span className="rounded-full border border-[#F5A623]/45 bg-[#F5A623]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#5A1220]">
                  Demo
                </span>
              </div>
              <p className="text-[11px] font-medium tracking-wide text-[#7A6E67]">
                TAGOLOAN COMMUNITY COLLEGE
              </p>
            </div>
          </div>

          <h1 id="demo-title" className="mt-4 text-2xl font-bold tracking-tight text-[#5A1220]">Try TCCSched</h1>
          <p className="mt-1 text-sm font-medium text-[#5A504A]">
            Explore TCCSched scheduling and approvals with a predefined demo account
          </p>

          <div className="mt-4 border-t border-[#EAE3DC] pt-4">
            <nav
              aria-label="Authentication mode"
              className="mx-auto inline-grid max-w-full grid-cols-2 rounded-xl bg-[#F3EFEA] p-1"
            >
              {PRIMARY_LOGIN_URL ? (
                <a
                  href={PRIMARY_LOGIN_URL}
                  className="inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold text-[#5A504A] transition-colors hover:text-[#5A1220] focus-visible:outline-2 focus-visible:outline-[#5A1220] sm:px-5"
                >
                  Sign in
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="inline-flex min-h-9 cursor-not-allowed items-center justify-center rounded-lg px-3 text-sm font-semibold text-[#9B8F88] sm:px-5"
                >
                  Sign in
                </span>
              )}

              <span
                aria-current="page"
                className="inline-flex min-h-9 items-center justify-center rounded-lg bg-[#5A1220] px-3 text-sm font-semibold text-white sm:px-5"
              >
                Demo access
              </span>
            </nav>
          </div>
        </header>

        {/* Body */}
        {directory && selected ? (
          <div className="mt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="demo-roles" className="text-sm font-bold text-[#1A1410]">
                Select a role
              </h2>
              <p className="text-xs text-[#7A6E67]">Demo data only · isolated from production</p>
            </div>
            <p className="mt-1 text-xs text-[#7A6E67]">
              Try it with sample records. Roles with multiple departments let you pick an account below.
            </p>

            <div className="mt-2 sm:hidden">
              <select
                aria-labelledby="demo-roles"
                aria-describedby="demo-role-description"
                className={`${SELECT_CLASS} min-h-11`}
                value={selected.role}
                disabled={opening}
                onChange={(event) => selectRole(event.target.value)}
              >
                {availableRoles.map(({ role }) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
              <p id="demo-role-description" className="mt-1 text-xs text-[#7A6E67]">
                {roleDescription}
              </p>
            </div>

            <ul
              data-repeatable-click
              aria-labelledby="demo-roles"
              className="mt-3 hidden grid-cols-2 gap-x-6 border-t border-[#EAE3DC] sm:grid"
            >
              {availableRoles.map(({ role, description, icon: Icon }) => {
                const active = role === selected.role;

                return (
                  <li key={role} className="border-b border-[#EAE3DC]">
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={opening}
                      onClick={() => selectRole(role)}
                      className={`group flex w-full items-center gap-3 px-2 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#5A1220] disabled:opacity-60 ${
                        active
                          ? 'bg-[#5A1220]/[0.05] text-[#5A1220]'
                          : 'hover:bg-[#FAF8F5]'
                      }`}
                    >
                      <Icon
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-[#5A1220]' : 'text-[#5A1220]/80 group-hover:text-[#5A1220]'
                        }`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm font-semibold ${active ? 'text-[#5A1220]' : 'text-[#1A1410]'}`}>
                          {ROLE_LABELS[role]}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-[#7A6E67]">
                          {description}
                        </span>
                      </span>
                      <ArrowRight
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-[#5A1220]' : 'text-[#9B8F88] group-hover:text-[#5A1220]'
                        }`}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Account & Department selection */}
            <div className="mt-4 space-y-3">
              {(departmentOptions.length > 1 || accountOptions.length > 1) && (
                <div
                  className={`grid gap-3 ${
                    departmentOptions.length > 1 && accountOptions.length > 1
                      ? 'sm:grid-cols-2'
                      : 'grid-cols-1'
                  }`}
                >
                  {departmentOptions.length > 1 && (
                    <div className="min-w-0">
                      <label htmlFor="demo-department" className="block text-xs font-semibold text-[#7A6E67]">
                        Department
                      </label>
                      <select
                        id="demo-department"
                        className={SELECT_CLASS}
                        value={selected.department_id ?? ''}
                        disabled={opening}
                        onChange={(event) =>
                          selectAccount(
                            roleAccounts.find(
                              (item) => item.department_id === Number(event.target.value)
                            )
                          )
                        }
                      >
                        {departmentOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {accountOptions.length > 1 && (
                    <div className="min-w-0">
                      <label htmlFor="demo-account" className="block text-xs font-semibold text-[#7A6E67]">
                        Account
                      </label>
                      <select
                        id="demo-account"
                        className={SELECT_CLASS}
                        value={selected.id}
                        disabled={opening}
                        onChange={(event) =>
                          selectAccount(
                            accountOptions.find((item) => item.id === Number(event.target.value))
                          )
                        }
                      >
                        {accountOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {demoAccountLabel(item)}
                            {item.program ? ` · ${item.program.code}` : ''}
                            {item.program?.major ? ` (${item.program.major})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* Selected user summary */}
              <div role="status" aria-atomic="true" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAE3DC] bg-white px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="break-words text-sm font-bold text-[#1A1410] sm:truncate">{demoAccountLabel(selected)}</p>
                  <p className="mt-0.5 break-words text-xs text-[#7A6E67] sm:truncate">
                    {department?.name ?? 'All demo departments'}
                    {selected.program ? ` · ${selected.program.name}` : ''}
                    {selected.program?.major ? ` (${selected.program.major})` : ''}
                  </p>
                </div>
                <span className="shrink-0 rounded-md bg-[#5A1220]/10 px-2.5 py-1 text-xs font-semibold text-[#5A1220]">
                  {ROLE_LABELS[selected.role]}
                </span>
              </div>
            </div>

            {/* Compact Demo Info */}
            <DemoSnapshot directory={directory} department={department} program={selected.program} />

            {/* Error & Primary CTA */}
            {accessError && (
              <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {accessError}
              </p>
            )}

            <button
              type="button"
              disabled={!selected || opening}
              aria-busy={opening}
              onClick={() => void openWorkspace()}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#5A1220] px-4 text-sm font-bold text-white transition-colors hover:bg-[#711B2B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5A1220] disabled:cursor-not-allowed disabled:opacity-65"
            >
              {opening ? (
                <>
                  <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
                  <span>Continuing as {ROLE_LABELS[selected.role]}…</span>
                </>
              ) : (
                <>
                  <span>Continue as {ROLE_LABELS[selected.role]}</span>
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="py-8 text-center">
            {loadError ? (
              <>
                <p role="alert" className="text-sm text-red-800">
                  {loadError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLoadError('');
                    setReload((value) => value + 1);
                  }}
                  className="mt-3 inline-flex min-h-9 items-center justify-center rounded-lg border border-[#E2D9D0] bg-white px-4 text-sm font-semibold text-[#1A1410] transition-colors hover:bg-[#FAF8F5]"
                >
                  Try again
                </button>
              </>
            ) : (
              <p role="status" className="inline-flex items-center gap-2 text-sm text-[#7A6E67]">
                {!directory && <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />}
                <span>{directory ? 'No demo workspaces are available.' : 'Loading demo workspaces…'}</span>
              </p>
            )}
          </div>
        )}

        {/* Footer */}
        <footer className="mt-6 border-t border-[#EAE3DC] pt-4 text-center text-xs text-[#7A6E67]">
          <p>© {new Date().getFullYear()} TCCSched · Tagoloan Community College</p>
        </footer>
      </section>
    </main>
  );
}
