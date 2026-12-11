import { AUTH_USER_KEY } from '../../lib/authStorage';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, LogOut, Settings } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { fetchCurrentUser, forgetCurrentUser } from '../../lib/currentUser';
import { useToast } from '../../context/ToastContext';
import { logoutCurrentSession } from '../../lib/authSession';
import ProfileAvatar from '../ui/ProfileAvatar';
import UserProfileModal, { type ProfileUser as StoredUser } from './UserProfileModal';
import { roleLabel as formatRoleLabel } from '../../lib/roles';
import { HEADER_PROFILE_BUTTON } from './headerStyles';

const roleLabel = (role?: string) => formatRoleLabel(role);

export default function UserProfileMenu() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [user, setUser] = useState<StoredUser | null>(() => {
    const raw = localStorage.getItem(AUTH_USER_KEY) || sessionStorage.getItem(AUTH_USER_KEY);
    try { return raw ? JSON.parse(raw) as StoredUser : null; } catch { return null; }
  });
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const role = user?.role?.toLowerCase() || 'vpaa';
  const photo = user?.profile_picture || user?.photo || user?.avatar;

  const setMenuOpen = (value: boolean) => {
    setOpen(value);
    window.dispatchEvent(new CustomEvent('profile-menu-state', { detail: { open: value } }));
  };

  useEffect(() => {
    fetchCurrentUser<StoredUser>().then(setUser).catch(() => {});
  }, []);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const handleProfileSaved = (saved: StoredUser) => {
    forgetCurrentUser();
    setUser((prev) => ({ ...prev, ...saved }));
    for (const storage of [localStorage, sessionStorage]) {
      const raw = storage.getItem(AUTH_USER_KEY);
      if (!raw) continue;
      try { storage.setItem(AUTH_USER_KEY, JSON.stringify({ ...JSON.parse(raw), ...saved })); } catch { }
    }
  };

  const logout = () => {
    setLoggingOut(true);
    logoutCurrentSession();
    toast.success('Logged Out', 'You have been successfully logged out.');
    navigate('/login', { replace: true });
  };

  return <div ref={wrapper} className="relative">
    <button id="sidebar-profile" type="button" onClick={() => setMenuOpen(!open)} aria-label="Open user profile menu" aria-haspopup="menu" aria-expanded={open} title={`${user?.name || 'Administrator'} · ${roleLabel(user?.role)}`} className={`relative ${HEADER_PROFILE_BUTTON} overflow-visible p-0`}>
      <ProfileAvatar src={photo} alt={user?.name || 'User'} className="h-[34px] w-[34px] rounded-full ring-2 ring-white/20" />
      <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-[#4e0a10]" aria-hidden="true">
        <ChevronDown className={`h-2.5 w-2.5 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={3} />
      </span>
    </button>
    {open && <div role="menu" className="absolute right-0 top-full z-[60] mt-2 max-h-[calc(100vh-5rem)] w-[min(18rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-[#4e0a10]/10 bg-white text-slate-900 shadow-[0_10px_24px_rgba(78,10,16,0.14),0_2px_4px_rgba(0,0,0,0.06)]">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <ProfileAvatar src={photo} className="h-10 w-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold leading-5">{user?.name || 'Administrator'}</p>
          <p className="truncate text-xs leading-4 text-[#4e0a10]/80">{roleLabel(user?.role)}</p>
          {(user?.email || user?.username) && <p className="truncate text-xs leading-4 text-slate-500" title={user?.email || user?.username}>{user?.email || user?.username}</p>}
          <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); setProfileOpen(true); }} className="mt-0.5 text-xs font-semibold text-[#4e0a10] underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none">See your profile</button>
        </div>
      </div>
      <div className="border-t border-[#4e0a10]/10 p-1">
        {role === 'vpaa' && <MenuRow icon={<Settings size={16} />} label="Settings" onClick={() => { setMenuOpen(false); navigate('/settings'); }} chevron />}
        <MenuRow icon={<LogOut size={16} />} label={loggingOut ? 'Signing out...' : 'Log Out'} onClick={logout} disabled={loggingOut} />
      </div>
    </div>}
    {profileOpen && <UserProfileModal onClose={() => setProfileOpen(false)} user={user} roleLabel={roleLabel(user?.role)} onSaved={handleProfileSaved} />}
  </div>;
}

function MenuRow({ icon, label, onClick, disabled = false, chevron = false }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; chevron?: boolean }) {
  return <button role="menuitem" type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-[#F7F4F0] disabled:opacity-50">
    <span className="flex shrink-0 text-[#4e0a10]">{icon}</span>
    <span className="flex-1 text-[13px] font-semibold">{label}</span>
    {chevron && <ChevronRight size={14} className="text-slate-400" />}
  </button>;
}
