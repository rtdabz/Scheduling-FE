import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ExternalLink, LogIn, Mail, Menu, X } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import logo from '../../assets/logo.jpg';
import campusBg from '../../assets/campus-bg.webp';
import { DEMO_ACCESS_URL, DEMO_PATH, PRIMARY_LOGIN_URL } from '../../lib/demoAccess';
import {
  ABOUT_POINTS,
  ADVISER,
  FEATURES,
  MENTOR,
  NAV_LINKS,
  ROLES,
  SCREENSHOTS,
  STEPS,
  SUPPORT_EMAIL,
  TEAM,
  type Screenshot,
  type ScreenshotView,
  type TeamMember,
} from './landingContent';
import { REDUCED_MOTION_QUERY, stagger, useLandingReveals } from './landingMotion';
import './landing.css';
import './landing-motion.css';

/** Frame title for one view, e.g. "VPAA Dashboard" for a screen with several role views. */
const viewName = (shot: Screenshot, view: ScreenshotView) =>
  view.name ?? (shot.views.length > 1 ? `${view.label} ${shot.label.replace(/s$/, '')}` : shot.label);

/** Sections the nav highlights. Unlisted sections (product tour, roles) keep the previous link active. */
const NAV_SECTION_IDS = NAV_LINKS.map((link) => link.href.slice(1));

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.(REDUCED_MOTION_QUERY).matches;

function GetStartedButton({ className = '' }: { className?: string }) {
  return (
    <Link to={PRIMARY_LOGIN_URL || DEMO_PATH} className={`landing-button landing-button-primary ${className}`}>
      Get Started
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

function AccessLinks({ className }: { className: string }) {
  const linkClassName = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-bold transition-colors';
  return (
    <div className={className}>
      {PRIMARY_LOGIN_URL && (
        <Link to={PRIMARY_LOGIN_URL} className={`landing-button-secondary landing-login ${linkClassName}`}>
          <LogIn className="h-4 w-4" aria-hidden="true" /> Login
        </Link>
      )}
      {DEMO_ACCESS_URL && (
        <Link to={DEMO_ACCESS_URL} reloadDocument className={`landing-button-primary border-transparent ${linkClassName}`}>
          Demo access
        </Link>
      )}
    </div>
  );
}

function SectionHeading({ id, eyebrow, title, description }: { id: string; eyebrow: string; title: string; description?: string }) {
  return (
    <div data-landing-reveal className="mx-auto max-w-3xl text-center">
      <p className="landing-kicker">{eyebrow}</p>
      <h2 id={id} className="landing-title mt-3">{title}</h2>
      {description && <p className="landing-copy mx-auto mt-3 max-w-xl">{description}</p>}
    </div>
  );
}

/** A screenshot framed as a browser window. */
function BrowserFrame({ name, view, hero = false }: { name: string; view: ScreenshotView; hero?: boolean }) {
  return (
    <figure className={`landing-frame min-w-0 overflow-hidden rounded-xl border border-border bg-white${hero ? ' landing-hero-float' : ''}`}>
      <div aria-hidden="true" className="relative flex items-center justify-center border-b border-border bg-parchment px-12 py-2">
        <div className="absolute left-3 flex gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-border" />
          <span className="h-1.5 w-1.5 rounded-full bg-border" />
          <span className="h-1.5 w-1.5 rounded-full bg-border" />
        </div>
        <div className="min-w-0 truncate text-xs text-[color:var(--landing-copy)]">
          tccsched.site<span className="hidden sm:inline">{view.path}</span>
        </div>
      </div>
      {view.src ? (
        <img
          key={view.src}
          src={view.src}
          alt={`${name} screen in TCCSched`}
          width={1600}
          height={view.height ?? 815}
          loading={hero ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={hero ? undefined : (event) => event.currentTarget.setAttribute('data-landing-image-ready', '')}
          className={`block h-auto w-full bg-parchment${hero ? '' : ' landing-tour-image'}`}
        />
      ) : (
        <div role="img" aria-label={`${name} screenshot coming soon`} className="flex aspect-[2/1] w-full flex-col items-center justify-center gap-2 bg-parchment p-4 text-center">
          <p className="font-display text-xl font-bold text-primary">{name}</p>
          <p className="landing-copy text-sm">Screenshot coming soon</p>
        </div>
      )}
      {!hero && view.src && (
        <figcaption className="flex justify-end border-t border-border px-3 py-1">
          <a
            href={view.src}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open full-size screenshot of ${name} (opens in a new tab)`}
            className="inline-flex min-h-9 items-center gap-1.5 rounded text-sm font-semibold text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
          >
            Open full-size screenshot <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </figcaption>
      )}
    </figure>
  );
}

function NavBar() {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState(NAV_SECTION_IDS[0]);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let frame = 0;
    let previous: string | undefined;
    const update = () => {
      frame = 0;
      const { scrollY } = window;
      headerRef.current?.toggleAttribute('data-scrolled', scrollY > 24);
      // The last nav section whose top has passed a line just under the header.
      const line = scrollY + 120;
      let current = NAV_SECTION_IDS[0];
      for (const id of NAV_SECTION_IDS) {
        const section = document.getElementById(id);
        if (section && section.offsetTop <= line) current = id;
      }
      if (window.innerHeight + scrollY >= document.documentElement.scrollHeight - 4) current = NAV_SECTION_IDS[NAV_SECTION_IDS.length - 1];
      if (current !== previous) {
        previous = current;
        setActiveId(current);
      }
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      menuButtonRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header ref={headerRef} className="landing-dark landing-nav-header fixed inset-x-0 top-0 z-50 border-b border-white/10">
      <nav className="landing-container flex h-16 items-center justify-between" aria-label="Main">
        <a href="#home" className="flex min-h-11 items-center gap-2.5 rounded-md">
          <img src={logo} alt="" width={36} height={36} className="h-9 w-9 rounded-full object-cover" />
          <span className="font-display text-xl font-bold text-white">TCC<span className="text-[color:var(--landing-amber)]">Sched</span></span>
        </a>

        <ul className="hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <a href={link.href} aria-current={link.href === `#${activeId}` ? 'location' : undefined} className="landing-nav-link">
                {link.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2">
          <AccessLinks className="hidden items-center gap-2 sm:flex" />
          <button
            ref={menuButtonRef}
            type="button"
            data-repeatable-click
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="landing-mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10 lg:hidden"
          >
            {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </nav>

      <nav id="landing-mobile-nav" hidden={!open} aria-label="Mobile" className="landing-mobile-nav max-h-[calc(100dvh-4rem-1px)] overflow-y-auto overscroll-y-contain border-t border-white/10 px-4 pb-4 pt-2 sm:px-6 lg:hidden">
        <ul className="space-y-1">
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <a
                href={link.href}
                onClick={() => setOpen(false)}
                aria-current={link.href === `#${activeId}` ? 'location' : undefined}
                className="landing-nav-link"
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>
        <AccessLinks className="mt-3 grid auto-cols-fr grid-flow-col gap-2 sm:hidden" />
      </nav>
    </header>
  );
}

/** The same campus photo frames the opening and closing sections. */
function CampusBackdrop({ priority = false }: { priority?: boolean }) {
  return (
    <div className="absolute inset-0" aria-hidden="true">
      <div className={`absolute inset-0${priority ? ' landing-hero-parallax' : ''}`}>
        <img
          src={campusBg}
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          data-landing-reveal={priority ? undefined : 'photo'}
          className={`h-full w-full object-cover object-center opacity-40${priority ? ' landing-hero-photo' : ''}`}
        />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-[#240409]/50 to-[#240409]/85" />
    </div>
  );
}

function Hero() {
  return (
    <section id="home" tabIndex={-1} aria-labelledby="hero-title" className="landing-dark relative scroll-mt-16 overflow-hidden bg-[var(--landing-maroon)] pb-[var(--landing-section-padding)] pt-[calc(4rem+var(--landing-section-padding))] focus:outline-none">
      <CampusBackdrop priority />
      <div className="landing-container relative grid items-center gap-8 lg:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)] lg:gap-10">
        <div className="mx-auto w-full max-w-xl text-center lg:mx-0 lg:text-left">
          <p className="landing-hero-enter landing-kicker">Tagoloan Community College</p>
          <h1 id="hero-title" className="landing-hero-title mt-4 font-display font-bold text-white">
            <span className="landing-hero-enter block" style={stagger(1)}>Simpler Academic Scheduling.</span>{' '}
            <span className="landing-hero-enter block text-[color:var(--landing-amber)]" style={stagger(2)}>Better Campus Coordination.</span>
          </h1>
          <p className="landing-hero-enter landing-copy mx-auto mt-5 max-w-[45ch] sm:text-lg lg:mx-0" style={stagger(3)}>
            TCCSched helps Tagoloan Community College plan class schedules, detect conflicts, and review scheduling recommendations in one centralized platform.
          </p>
          <div className="landing-hero-enter mx-auto mt-7 flex max-w-sm flex-col items-center gap-3 sm:max-w-none sm:flex-row sm:justify-center lg:justify-start" style={stagger(4)}>
            <GetStartedButton className="w-full sm:w-auto" />
            <a href="#showcase" className="landing-button landing-button-secondary w-full sm:w-auto">
              View Product Tour
            </a>
          </div>
        </div>

        <div className="landing-hero-enter mx-auto w-full max-w-3xl" style={stagger(3)}>
          <BrowserFrame name={viewName(SCREENSHOTS[0], SCREENSHOTS[0].views[0])} view={SCREENSHOTS[0].views[0]} hero />
        </div>
      </div>
    </section>
  );
}

function Showcase() {
  const [active, setActive] = useState(0);
  const [viewIndex, setViewIndex] = useState(0);
  const shot = SCREENSHOTS[active];
  const view = shot.views[Math.min(viewIndex, shot.views.length - 1)];
  const hasViews = shot.views.length > 1;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectTab = (index: number, focus = false) => {
    setActive(index);
    setViewIndex(0);
    if (focus) tabRefs.current[index]?.focus();
  };

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const last = SCREENSHOTS.length - 1;
    const keys: Record<string, number> = { ArrowRight: active === last ? 0 : active + 1, ArrowLeft: active === 0 ? last : active - 1, Home: 0, End: last };
    const next = keys[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(next, true);
  };

  return (
    <section id="showcase" tabIndex={-1} aria-labelledby="showcase-title" className="landing-section bg-parchment focus:outline-none">
      <div className="landing-container">
        <SectionHeading id="showcase-title" eyebrow="Product Tour" title="Explore TCCSched in Action" description="Take a closer look at the tools and features that help manage academic scheduling." />

        <div className="landing-section-gap">
          <div role="tablist" aria-label="System screens" data-repeatable-click onKeyDown={onTabKeyDown} className="mx-auto flex w-fit max-w-full flex-wrap justify-center gap-1 rounded-xl border border-border bg-white p-1.5">
            {SCREENSHOTS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`showcase-tab-${item.id}`}
                aria-selected={index === active}
                aria-controls="showcase-panel"
                tabIndex={index === active ? 0 : -1}
                ref={(element) => { tabRefs.current[index] = element; }}
                onClick={() => selectTab(index)}
                data-landing-reveal
                style={stagger(index + 1)}
                className="landing-tour-tab"
              >
                {item.label}
              </button>
            ))}
          </div>

          <div id="showcase-panel" role="tabpanel" tabIndex={0} aria-labelledby={`showcase-tab-${shot.id}`} data-landing-reveal style={stagger(3)} className="mt-6 grid items-start gap-5 rounded-xl sm:mt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.35fr)] lg:gap-8">
            <div className="min-w-0 lg:pt-2">
              <div key={shot.id} className="landing-tour-copy">
                <h3 className="font-display text-2xl font-bold leading-tight">{shot.title}</h3>
                <p className="landing-copy mt-2 max-w-prose">{shot.caption}</p>
              </div>
              {hasViews && (
                <div className="mt-4">
                  <div role="group" aria-label={`${shot.label} views`} data-repeatable-click className="flex flex-wrap gap-2 lg:flex-col">
                    {shot.views.map((item, index) => (
                      <button
                        key={item.label}
                        type="button"
                        aria-pressed={item === view}
                        onClick={() => setViewIndex(index)}
                        aria-describedby={item === view && view.caption ? 'showcase-view-caption' : undefined}
                        className="landing-tour-view"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {view.caption && <p key={view.label} id="showcase-view-caption" className="landing-tour-copy landing-copy mt-3 max-w-prose text-sm">{view.caption}</p>}
                </div>
              )}
            </div>
            <BrowserFrame name={viewName(shot, view)} view={view} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section id="features" tabIndex={-1} aria-labelledby="features-title" className="landing-section bg-white focus:outline-none">
      <div className="landing-container">
        <SectionHeading id="features-title" eyebrow="Core Features" title="Everything an Academic Office Needs to Schedule with Confidence" />
        <div className="landing-section-gap grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <article key={feature.title} data-landing-reveal style={stagger(index + 1)} className="landing-card landing-card-hover landing-lift">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--landing-maroon)] text-[color:var(--landing-amber)]">
                <feature.icon className="landing-card-icon h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-lg font-bold leading-snug">{feature.title}</h3>
              <p className="landing-copy mt-2">{feature.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" tabIndex={-1} aria-labelledby="workflow-title" className="landing-section bg-parchment focus:outline-none">
      <div className="landing-container">
        <SectionHeading id="workflow-title" eyebrow="How It Works" title="From Preparation to Final Approval" description="The same five steps guide each department through academic scheduling." />
        <div className="landing-section-gap relative">
          <div data-landing-reveal="line" className="absolute inset-x-[9%] top-[1.375rem] hidden h-px bg-primary/30 lg:block" aria-hidden="true" />
          <ol role="list" className="relative grid gap-4 lg:grid-cols-5">
            {STEPS.map((step, index) => (
              <li key={step.title} data-landing-reveal style={stagger(index + 1)} className="relative flex min-w-0 gap-3 sm:gap-4 lg:flex-col lg:items-center lg:text-center">
                {index < STEPS.length - 1 && (
                  <span className="landing-step-connector absolute -bottom-5 left-[1.375rem] top-5 w-px bg-primary/30 lg:hidden" aria-hidden="true" />
                )}
                <span aria-hidden="true" className="landing-step-number relative z-10 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-4 border-parchment bg-[var(--landing-maroon)] text-base font-bold text-[color:var(--landing-amber)]">
                  {index + 1}
                </span>
                <div className="landing-lift landing-detail-card flex-1 rounded-xl border border-border bg-white p-4 lg:w-full">
                  <step.icon className="h-5 w-5 text-[color:var(--landing-maroon)] lg:mx-auto" aria-hidden="true" />
                  <h3 className="mt-2 font-bold leading-snug">{step.title}</h3>
                  <p className="landing-copy mt-2 text-[15px]">{step.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

function Roles() {
  return (
    <section id="roles" tabIndex={-1} aria-labelledby="roles-title" className="landing-dark landing-section bg-[var(--landing-maroon)] focus:outline-none">
      <div className="landing-container">
        <div className="text-white">
          <SectionHeading id="roles-title" eyebrow="Roles and Responsibilities" title="Built Around the People Who Schedule and Approve" />
        </div>
        <div className="landing-section-gap grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ROLES.map((role, index) => (
            <article key={role.role} data-landing-reveal style={stagger(index + 1)} className="landing-lift landing-role-card rounded-xl border border-white/20 bg-white/[0.08] p-5 sm:p-6">
              <h3 className="font-display text-2xl font-bold leading-tight text-white">{role.role}</h3>
              <span className="landing-role-accent mt-3 block h-0.5 w-7 bg-[var(--landing-amber)]" aria-hidden="true" />
              <p className="landing-copy mt-3">{role.summary}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function About() {
  return (
    <section id="about" tabIndex={-1} aria-labelledby="about-title" className="landing-section bg-white focus:outline-none">
      <div className="landing-container grid items-center gap-7 lg:grid-cols-2 lg:gap-12">
        <div>
          <div data-landing-reveal>
            <p className="landing-kicker">About TCCSched</p>
            <h2 id="about-title" className="landing-title mt-3 [text-wrap:wrap]">Academic Scheduling, Built for Tagoloan Community College</h2>
          </div>
          <div data-landing-reveal style={stagger(1)} className="landing-copy mt-5 max-w-[60ch] space-y-3">
            <p>TCCSched is a web-based academic scheduling system designed to help Tagoloan Community College organize and manage class schedules in one centralized platform.</p>
            <p>It helps departments prepare schedules, detect conflicts, and review scheduling recommendations based on established academic rules and requirements.</p>
            <p>Through a structured review and approval process, TCCSched helps ensure that scheduling decisions are organized, consistent, and easier to manage across the college.</p>
          </div>
        </div>
        <div className="grid gap-4 sm:auto-rows-fr sm:grid-cols-2">
          {ABOUT_POINTS.map((point, index) => (
            <article key={point.title} data-landing-reveal style={stagger(index + 2)} className="landing-lift landing-detail-card rounded-xl border border-border bg-parchment p-5">
              <point.icon className="h-5 w-5 text-[color:var(--landing-maroon)]" aria-hidden="true" />
              <h3 className="mt-3 font-bold leading-snug">{point.title}</h3>
              <p className="landing-copy mt-2 text-[15px]">{point.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function ProfileLinks({ member }: { member: TeamMember }) {
  if (!member.github && !member.linkedin) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {([['GitHub', member.github], ['LinkedIn', member.linkedin]] as const).map(([label, href]) => href && (
        <a key={label} href={href} target="_blank" rel="noopener noreferrer" aria-label={`${member.name} on ${label} (opens in a new tab)`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-white px-3 text-xs font-semibold text-text transition-colors hover:border-primary hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-dark">
          {label} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

function TeamCard({ member, onOpen, leader = false }: { member: TeamMember; onOpen: (member: TeamMember) => void; leader?: boolean }) {
  const NameHeading = leader ? 'h3' : 'h4';

  return (
    <article className={`landing-profile-card landing-card-hover landing-lift relative flex h-full flex-col items-center rounded-xl border bg-white p-4 text-center ${leader ? 'border-[#dfbd87] sm:py-5' : 'border-border'}`}>
      <p className={`mb-2 text-sm font-bold ${leader ? 'text-[color:var(--landing-amber-ink)]' : 'text-[color:var(--landing-maroon)]'}`}>
        {member.role}
      </p>
      <NameHeading className={`mb-2 font-display font-bold leading-snug ${leader ? 'text-xl sm:text-2xl' : 'text-[1.0625rem]'}`}>
        {member.name}
      </NameHeading>
      <button
        type="button"
        data-repeatable-click
        onClick={() => onOpen(member)}
        aria-haspopup="dialog"
        aria-label={`View profile for ${member.name}, ${member.role}`}
        className="landing-profile-action mt-auto inline-flex min-h-7 items-center gap-1 text-sm font-semibold text-primary after:absolute after:inset-0 after:rounded-xl hover:underline hover:underline-offset-4"
      >
        View profile <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </article>
  );
}

function ProfileSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-sans text-xs font-bold uppercase tracking-[0.14em] text-accent-dark">{title}</h3>
      <div className="mt-2 text-[15px] leading-relaxed text-text">{children}</div>
    </section>
  );
}

const CLOSE_ANIMATION_MS = 160;

/** Profile of one team member, on the shared app dialog (Escape, backdrop, focus trap, scroll lock). */
function TeamProfileModal({ member, onClose }: { member: TeamMember | null; onClose: () => void }) {
  const [closing, setClosing] = useState(false);

  const requestClose = useCallback(() => {
    if (prefersReducedMotion()) onClose();
    else setClosing(true);
  }, [onClose]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, CLOSE_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [closing, onClose]);

  if (!member) return null;
  const roleHeading = member === ADVISER || member === MENTOR ? 'Role in the project' : 'Responsibilities';

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={member.name}
      description={member.role}
      size="form"
      closeLabel="Close profile"
      headerClassName="bg-[#5A1220]"
      titleClassName="font-display text-xl font-bold leading-tight text-white"
      className={`my-auto transition-[opacity,transform] duration-150 ease-out ${closing ? 'scale-[0.97] opacity-0' : 'motion-safe:animate-modalIn'}`}
      bodyClassName="overscroll-y-contain"
    >
      <div className="space-y-5 p-5 empty:hidden sm:p-6">
        {member.responsibilities && member.responsibilities.length > 0 && (
          <ProfileSection title={roleHeading}>
            <ul className="space-y-2">
              {member.responsibilities.map((item) => (
                <li key={item} className="flex gap-2.5">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-accent-dark" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </ProfileSection>
        )}
        {member.contribution && (
          <ProfileSection title="Contribution to TCCSched">
            <p>{member.contribution}</p>
          </ProfileSection>
        )}
        <ProfileLinks member={member} />
      </div>
    </Modal>
  );
}

function Team() {
  const [selected, setSelected] = useState<TeamMember | null>(null);
  const closeProfile = useCallback(() => setSelected(null), []);

  return (
    <section id="team" tabIndex={-1} aria-labelledby="team-title" className="landing-section bg-parchment focus:outline-none">
      <div className="landing-container">
        <h2 id="team-title" data-landing-reveal className="landing-title text-center">Meet the Team Behind TCCSched</h2>
        <ul role="list" className="landing-section-gap mx-auto grid max-w-3xl gap-4 sm:grid-cols-2">
          {[ADVISER, MENTOR].map((member, index) => (
            <li key={member.role} data-landing-reveal style={stagger(index + 1)}>
              <TeamCard member={member} onOpen={setSelected} leader />
            </li>
          ))}
        </ul>

        <h3 data-landing-reveal style={stagger(3)} className="landing-kicker mt-8 text-center sm:mt-10">Development Team</h3>
        <ul role="list" className="mx-auto mt-4 grid max-w-4xl grid-cols-1 gap-3 min-[460px]:grid-cols-2 sm:gap-4 lg:grid-cols-3 min-[1400px]:max-w-none min-[1400px]:grid-cols-6">
          {TEAM.map((member, index) => (
            <li key={member.role} data-landing-reveal style={stagger(index + 4)}>
              <TeamCard member={member} onOpen={setSelected} />
            </li>
          ))}
        </ul>
      </div>
      <TeamProfileModal member={selected} onClose={closeProfile} />
    </section>
  );
}

function FinalCta() {
  return (
    <section aria-labelledby="cta-title" className="landing-dark landing-section relative overflow-hidden bg-[var(--landing-maroon)]">
      <CampusBackdrop />
      <div className="landing-container relative text-center">
        <h2 id="cta-title" data-landing-reveal className="landing-title mx-auto max-w-3xl text-white">Ready to Simplify Academic Scheduling?</h2>
        <p data-landing-reveal style={stagger(1)} className="landing-copy mx-auto mt-4 max-w-[48ch] sm:text-lg">Organize class schedules, identify conflicts, and streamline academic coordination with TCCSched.</p>
        <div data-landing-reveal style={stagger(3)}>
          <GetStartedButton className="mt-7 w-full max-w-sm sm:w-auto" />
          <p className="mt-4 text-sm">For authorized Tagoloan Community College personnel.</p>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="landing-dark bg-[var(--landing-maroon-deep)]">
      <div data-landing-reveal="fade" className="landing-container grid grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] gap-x-5 gap-y-7 py-9 md:grid-cols-[1.5fr_1fr_1fr] md:gap-8 md:py-12">
        <div className="col-span-2 md:col-span-1">
          <div className="flex items-center gap-2.5">
            <img src={logo} alt="" width={36} height={36} className="h-9 w-9 rounded-full object-cover" />
            <span className="font-display text-xl font-bold text-white">TCC<span className="text-[color:var(--landing-amber)]">Sched</span></span>
          </div>
          <p className="landing-copy mt-3 max-w-sm text-[15px]">
            Academic Scheduling System of Tagoloan Community College, Tagoloan, Misamis Oriental.
          </p>
        </div>
        <nav aria-label="Footer">
          <h2 className="landing-kicker">Explore</h2>
          <ul className="mt-2 text-[15px]">
            {NAV_LINKS.map((link) => (
              <li key={link.href}><a href={link.href} className="landing-footer-link inline-flex min-h-8 items-center rounded hover:text-white">{link.label}</a></li>
            ))}
          </ul>
        </nav>
        <div>
          <h2 className="landing-kicker">Access</h2>
          <ul className="mt-2 text-[15px]">
            {PRIMARY_LOGIN_URL && <li><Link to={PRIMARY_LOGIN_URL} className="landing-footer-link inline-flex min-h-8 items-center gap-1.5 rounded font-semibold text-white"><LogIn className="h-4 w-4" aria-hidden="true" /> Login</Link></li>}
            {SUPPORT_EMAIL && (
              <li>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="landing-footer-link inline-flex min-h-8 items-center gap-1.5 break-all rounded hover:text-white">
                  <Mail className="h-4 w-4" aria-hidden="true" /> {SUPPORT_EMAIL}
                </a>
              </li>
            )}
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="landing-container py-4 text-sm">
          © {new Date().getFullYear()} TCCSched · Tagoloan Community College. All rights reserved.
        </p>
      </div>
    </footer>
  );
}

export default function LandingPage() {
  const pageRef = useRef<HTMLDivElement>(null);
  useLandingReveals(pageRef);

  useLayoutEffect(() => {
    // The browser may look for the fragment before this lazy route mounts.
    const { hash } = window.location;
    if (!hash) return;
    let fragment: string;
    try {
      fragment = decodeURIComponent(hash.slice(1));
    } catch {
      return;
    }
    const target = document.getElementById(fragment);
    if (!target) return;
    target.scrollIntoView({ behavior: 'instant' });
    target.focus({ preventScroll: true });

    if (document.fonts.status !== 'loading') return;
    // Web fonts can move the section after the initial scroll. Yield to any user interaction.
    const pending = new AbortController();
    const cancel = () => pending.abort();
    for (const type of ['pointerdown', 'keydown', 'wheel']) {
      window.addEventListener(type, cancel, { passive: true, signal: pending.signal });
    }
    void document.fonts.ready.then(() => {
      if (!pending.signal.aborted && window.location.hash === hash && document.activeElement === target) {
        target.scrollIntoView({ behavior: 'instant' });
      }
      cancel();
    });
    return cancel;
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('motion-safe:scroll-smooth');
    return () => root.classList.remove('motion-safe:scroll-smooth');
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = 'TCCSched · Academic Scheduling for Tagoloan Community College';
    return () => { document.title = previous; };
  }, []);

  return (
    <div ref={pageRef} className="landing-page min-h-screen bg-white font-sans text-text antialiased">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary">
        Skip to content
      </a>
      <NavBar />
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <Hero />
        <Showcase />
        <Features />
        <HowItWorks />
        <Roles />
        <About />
        <Team />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}
