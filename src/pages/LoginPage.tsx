import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Lock, Eye, EyeOff, KeyRound } from 'lucide-react';
import logo from '../assets/logo.jpg';
import campusBg from '../assets/campus-bg.webp';
import loginPattern from '../assets/login-pattern.jpg';
import googleLogo from '../assets/google-logo.svg';
import { useToast } from '../context/ToastContext';
import Modal from '../components/ui/Modal';
import { ModalButton, ModalField } from '../components/ui/ModalForm';
import { modalBody, modalControl } from '../components/ui/modalStyles';
import api from '../lib/api';
import { clearDataCache } from '../lib/dataCache';
import { writeLastActivity } from '../lib/sessionTimeout';
import { AxiosError } from 'axios';
import { dashboardPathForRole, isAccountRole, roleLabel } from '../lib/roles';
import { captureDeviceLocation, settleWithin, type DeviceLocationPayload } from '../lib/deviceLocation';
import { RELEASE_CHECK_KEY } from '../lib/systemReleases';

/** Longest a sign-in waits for a device fix that is still pending at submit. */
const LOCATION_WAIT_MS = 2500;

interface LoginResponse {
  token: string;
  user: {
    role: string;
  };
}

interface ApiErrorResponse {
  message?: string;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [entryParams] = useState(() => new URLSearchParams(window.location.search));
  const token = entryParams.get('reset_token');
  const email = entryParams.get('email');
  const hasResetLink = Boolean(token && email);
  const [username, setUsername] = useState(hasResetLink ? email ?? '' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // Started when the user begins signing in, so the permission prompt appears in context, not on page load.
  const pendingLocation = useRef<Promise<DeviceLocationPayload | null> | null>(null);
  const startLocation = () => {
    pendingLocation.current ??= captureDeviceLocation({ allowPrompt: true });
  };
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [showForgot, setShowForgot] = useState(false);
  const [isSendingResetLink, setIsSendingResetLink] = useState(false);
  const resetToken = hasResetLink ? token ?? '' : '';
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [isResetMode, setIsResetMode] = useState(hasResetLink);
  const [isInviteMode, setIsInviteMode] = useState(hasResetLink && entryParams.get('invite') === '1');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [resetMismatch, setResetMismatch] = useState(false);


  const leaveResetMode = () => {
    setIsResetMode(false);
    setIsInviteMode(false);
    setResetPassword('');
    setResetConfirmation('');
    setResetMismatch(false);
  };

  const navigateAfterLogin = (user: LoginResponse['user']) => {
    const toastId = toast.success('Login Successful', `Welcome back ${isAccountRole(user.role) ? roleLabel(user.role) : 'User'}!`);
    sessionStorage.setItem(RELEASE_CHECK_KEY, toastId);
    navigate(dashboardPathForRole(user.role));
  };

  const storeLogin = (response: LoginResponse) => {
    clearDataCache();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem('token', response.token);
    storage.setItem('user', JSON.stringify(response.user));
    writeLastActivity(Date.now());
    navigateAfterLogin(response.user);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const googleCode = params.get('google_code');
    const googleState = params.get('google_state');
    const googleError = params.get('google_error');
    const token = params.get('reset_token');
    if (googleError) toast.error('Google Login Failed', googleError);
    const expectedGoogleState = sessionStorage.getItem('google_oauth_state');
    if (googleCode && googleState && expectedGoogleState && googleState === expectedGoogleState) {
      // Returning from Google: attach a fix only if location was already granted (no prompt here).
      settleWithin(captureDeviceLocation({ allowPrompt: false }), LOCATION_WAIT_MS)
        .then(deviceLocation => api.post<LoginResponse>('/auth/google/exchange', {
          code: googleCode, state: googleState, ...(deviceLocation ? { device_location: deviceLocation } : {}),
        }))
        .then(({ data }) => storeLogin(data))
        .catch((error: AxiosError<ApiErrorResponse>) => toast.error('Google Login Failed', error.response?.data?.message || 'The Google login request expired.'))
        .finally(() => sessionStorage.removeItem('google_oauth_state'));
    } else if (googleCode) {
      toast.error('Google Login Failed', 'The Google login request did not originate from this browser.');
    }
    if (googleCode || googleState || googleError || token) window.history.replaceState({}, document.title, window.location.pathname);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setIsLoading(true);
    try {
      startLocation();
      const deviceLocation = await settleWithin(pendingLocation.current!, LOCATION_WAIT_MS);
      pendingLocation.current = null; // A retry takes a fresh fix.
      const res = await api.post<LoginResponse>('/login', {
        username: username.trim(), password, ...(deviceLocation ? { device_location: deviceLocation } : {}),
      });
      storeLogin(res.data);
    } catch (error) {
      const axiosError = error as AxiosError<ApiErrorResponse>;
      const message = axiosError.response?.data?.message
        || (axiosError.request ? 'Unable to reach the server. Please check that the backend is running.' : 'Unable to sign in.');
      toast.error('Login Failed', message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (isLoading || isGoogleLoading) return;
    setIsGoogleLoading(true);
    try {
      const { data } = await api.get<{ url: string; state: string }>('/auth/google/redirect');
      sessionStorage.setItem('google_oauth_state', data.state);
      window.location.assign(data.url);
    } catch (error) {
      const axiosError = error as AxiosError<ApiErrorResponse>;
      toast.error('Google Login Unavailable', axiosError.response?.data?.message || 'Google login is not configured.');
      setIsGoogleLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSendingResetLink) return;
    setIsSendingResetLink(true);
    try {
      const { data } = await api.post<{ message: string }>('/forgot-password', { email: forgotEmail.trim() });
      toast.success('Check your email', data.message);
      setShowForgot(false);
    } catch (error) {
      const axiosError = error as AxiosError<ApiErrorResponse>;
      toast.error('Unable to send reset link', axiosError.response?.data?.message || 'Enter a valid email address.');
    } finally {
      setIsSendingResetLink(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUpdatingPassword) return;
    if (resetPassword !== resetConfirmation) {
      setResetMismatch(true);
      return;
    }
    setIsUpdatingPassword(true);
    try {
      const { data } = await api.post<{ message: string }>('/reset-password', { token: resetToken, email: username, password: resetPassword, password_confirmation: resetConfirmation, invite: isInviteMode });
      toast.success(isInviteMode ? 'Account ready' : 'Password updated', data.message);
      leaveResetMode();
      window.history.replaceState(null, '', window.location.pathname);
      setPassword('');
    } catch (error) {
      const axiosError = error as AxiosError<ApiErrorResponse>;
      toast.error(isInviteMode ? 'Account setup failed' : 'Password reset failed', axiosError.response?.data?.message || 'Use a stronger password and try again.');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  return (
    <div className="min-h-screen flex w-full relative font-sans">
      <div className="hidden md:flex flex-1 relative bg-[#4e0a10] overflow-hidden items-center justify-center p-12">
        <div className="absolute inset-0 z-0">
          <img
            src={campusBg}
            alt="Tagoloan Community College Campus"
            className="w-full h-full object-cover opacity-45 filter contrast-105 saturate-110 object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#36060b] via-[#4e0a10]/75 to-[#5A1220]/65 mix-blend-multiply" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/55" />
        </div>

        <div className="relative z-20 flex flex-col items-center text-center max-w-lg">
          <img src={logo} alt="TCC Logo" className="w-28 h-28 object-contain rounded-full mb-6 shadow-2xl ring-4 ring-[#C9952A]/40 bg-white/10 p-1 backdrop-blur-xs" />
          <h1 className="font-display text-4xl text-white font-bold mb-2 drop-shadow-md">Tagoloan Community College</h1>
          <p className="text-[#E8D5C4] text-xs font-bold tracking-widest uppercase opacity-95 drop-shadow-sm bg-[#5A1220]/60 px-4 py-1.5 rounded-full border border-[#C9952A]/30 backdrop-blur-xs">
            Academic Scheduling System
          </p>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 relative overflow-hidden bg-white">
        <img
          src={loginPattern}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover pointer-events-none opacity-90"
        />

        <div 
          className="w-full max-w-md bg-white/75 backdrop-blur-xl p-10 sm:p-12 rounded-3xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.22)] border-2 border-gray-300/90 transition-all relative z-10"
        >
          <h2 
            className="text-primary font-display text-2xl mb-2" 
            style={{ animationDelay: '0s' }}
          >
            TCC Scheduling
          </h2>
          <h3 
            className="text-text font-display text-3xl font-bold mb-2"
            style={{ animationDelay: '0.1s' }}
          >
            {isInviteMode ? 'Set up your account' : isResetMode ? 'Reset your password' : 'Welcome back'}
          </h3>
          <p 
            className="text-muted text-sm mb-8"
            style={{ animationDelay: '0.2s' }}
          >
            {isInviteMode ? 'Choose a password for your new TCC Scheduling account' : isResetMode ? 'Choose a new password for your TCC Scheduling account' : 'Sign in to your administrator account'}
          </p>

          {isResetMode ? (
            <form onSubmit={handleResetPassword} className="space-y-5">
              <div>
                <label htmlFor="reset-password" className="mb-1.5 block text-xs font-semibold text-text">New password <span className="font-normal text-muted">(at least 10 characters)</span></label>
                <div className="relative">
                  <input id="reset-password" type={showResetPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={10} value={resetPassword} onChange={(e) => { setResetPassword(e.target.value); setResetMismatch(false); }} className="w-full h-12 pl-4 pr-12 bg-white/60 border border-gray-300 rounded-xl text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((v) => !v)}
                    aria-label={showResetPassword ? 'Hide passwords' : 'Show passwords'}
                    aria-pressed={showResetPassword}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-muted hover:text-text transition-colors"
                  >
                    {showResetPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="reset-confirmation" className="mb-1.5 block text-xs font-semibold text-text">Confirm new password</label>
                <div className="relative">
                  <input id="reset-confirmation" type={showResetPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={10} value={resetConfirmation} onChange={(e) => { setResetConfirmation(e.target.value); setResetMismatch(false); }} aria-invalid={resetMismatch} aria-describedby={resetMismatch ? 'reset-mismatch' : undefined} className={`w-full h-12 pl-4 pr-12 bg-white/60 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/20 ${resetMismatch ? 'border-red-500' : 'border-gray-300 focus:border-primary'}`} />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((v) => !v)}
                    aria-label={showResetPassword ? 'Hide passwords' : 'Show passwords'}
                    aria-pressed={showResetPassword}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-muted hover:text-text transition-colors"
                  >
                    {showResetPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {resetMismatch && <p id="reset-mismatch" className="mt-1 text-xs font-semibold text-red-600">The two passwords do not match.</p>}
              </div>
              <button type="submit" disabled={isUpdatingPassword} className="w-full h-12 bg-primary text-white font-semibold rounded-xl disabled:opacity-50 disabled:pointer-events-none">
                {isUpdatingPassword ? 'Saving...' : isInviteMode ? 'Set password' : 'Update password'}
              </button>
              <button type="button" onClick={leaveResetMode} className="w-full text-sm text-primary hover:underline">
                Back to sign in
              </button>
            </form>
          ) : <form onSubmit={handleSubmit} onFocus={startLocation} className="space-y-5" style={{ animationDelay: '0.3s' }}>
            <div className="relative pt-1">
              <input
                id="username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder=" "
                className="peer block w-full h-12 pl-11 pr-4 bg-white/60 border border-gray-300 rounded-xl text-sm text-text focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all duration-200 outline-none"
              />
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-muted peer-focus:text-primary transition-colors">
                <User className="h-5 w-5" />
              </div>
              <label
                htmlFor="username"
                className="absolute left-9 -top-1.5 bg-white px-1.5 text-xs text-primary font-semibold transition-all duration-200 pointer-events-none rounded
                  peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:text-sm peer-placeholder-shown:text-muted peer-placeholder-shown:font-normal peer-placeholder-shown:bg-transparent
                  peer-focus:-top-1.5 peer-focus:translate-y-0 peer-focus:text-xs peer-focus:text-primary peer-focus:font-semibold peer-focus:bg-white"
              >
                Username
              </label>
            </div>

            <div className="relative pt-1">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder=" "
                className="peer block w-full h-12 pl-11 pr-11 bg-white/60 border border-gray-300 rounded-xl text-sm text-text focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all duration-200 outline-none"
              />
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-muted peer-focus:text-primary transition-colors">
                <Lock className="h-5 w-5" />
              </div>
              <label
                htmlFor="password"
                className="absolute left-9 -top-1.5 bg-white px-1.5 text-xs text-primary font-semibold transition-all duration-200 pointer-events-none rounded
                  peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:text-sm peer-placeholder-shown:text-muted peer-placeholder-shown:font-normal peer-placeholder-shown:bg-transparent
                  peer-focus:-top-1.5 peer-focus:translate-y-0 peer-focus:text-xs peer-focus:text-primary peer-focus:font-semibold peer-focus:bg-white"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-muted hover:text-text transition-colors"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>

            <div className="flex items-center justify-between mt-5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer select-none text-text">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-primary focus:ring-accent/20 focus:ring-offset-0 focus:ring-2 accent-primary transition-all cursor-pointer"
                />
                <span className="text-sm font-medium">Remember Me</span>
              </label>
              <button type="button" onClick={() => setShowForgot(true)} className="text-sm text-primary hover:underline flex items-center gap-1">
                <KeyRound className="h-4 w-4" /> Forgot password?
              </button>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-12 bg-primary hover:bg-primary-dark text-white font-semibold rounded-xl transition-all duration-300 active:scale-[0.98] relative overflow-hidden group disabled:opacity-50 disabled:pointer-events-none"
              >
                <span className="relative z-10 flex items-center justify-center gap-2">
                  {isLoading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Sign In
                    </>
                  ) : (
                    'Sign In'
                  )}
                </span>
                <div className="absolute inset-0 bg-[linear-gradient(110deg,transparent,rgba(255,255,255,0.1),transparent)] bg-[length:200%_100%] animate-shimmer opacity-0 group-hover:opacity-100 transition-opacity" />
              </button>
            </div>
            <div className="relative flex items-center py-2"><div className="grow border-t border-gray-300" /><span className="px-3 text-xs text-muted">OR</span><div className="grow border-t border-gray-300" /></div>
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={isLoading || isGoogleLoading}
              className="w-full h-12 bg-white border border-gray-300 text-text font-semibold rounded-xl flex items-center justify-center gap-2 hover:bg-gray-50 transition-all duration-300 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
            >
              {isGoogleLoading ? (
                <>
                  <span className="w-4 h-4 border-2 border-gray-500 border-t-transparent rounded-full animate-spin" />
                  Connecting...
                </>
              ) : (
                <>
                  <img src={googleLogo} alt="" className="h-5 w-5" />
                  Continue with Google
                </>
              )}
            </button>
          </form>}

          <div 
            className="mt-8 flex items-center justify-center gap-2 text-xs text-muted"
            style={{ animationDelay: '0.4s' }}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Authorized personnel only</span>
          </div>
        </div>
        <Modal
          isOpen={showForgot}
          onClose={() => setShowForgot(false)}
          title="Reset password"
          description="We will email a reset link to your institutional address."
          size="sm"
          closeOnEscape={!isSendingResetLink}
          footer={<>
            <ModalButton onClick={() => setShowForgot(false)} disabled={isSendingResetLink}>Cancel</ModalButton>
            <ModalButton type="submit" form="forgot-password-form" variant="primary" disabled={isSendingResetLink}>
              {isSendingResetLink ? 'Sending...' : 'Send link'}
            </ModalButton>
          </>}
        >
          <form id="forgot-password-form" onSubmit={handleForgotPassword} className={modalBody}>
            <ModalField label="Account email" htmlFor="forgot-password-email" required hint="Enter the email on your account. VPAA: use your verified recovery Gmail.">
              <input
                id="forgot-password-email"
                type="email"
                required
                data-autofocus
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="name@school.edu.ph"
                className={modalControl()}
              />
            </ModalField>
          </form>
        </Modal>
      </div>
    </div>
  );
}
