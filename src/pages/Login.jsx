import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Sparkles, Search, GitBranch, Rocket, CheckCircle2 } from 'lucide-react';
import { supabase } from '../supabaseClient.js';
import { useAuth } from '../hooks/useAuth.js';
import Button from '../components/ui/Button.jsx';

const PROOF_POINTS = [
  { icon: Search, text: 'Analyzes your website and finds real keyword opportunities' },
  { icon: GitBranch, text: 'Writes, validates, and renders every page automatically' },
  { icon: Rocket, text: 'Publishes one page at a time — each one confirmed live' },
];

// Reuses the exact same Supabase Auth project/flow as the rest of this
// repo (email/password + Google OAuth) — no second auth system, no second
// users table, no change to any auth call below. Premium redesign pass:
// a two-column split (dark brand panel + light form panel) on desktop,
// collapsing to a single column on mobile — the classic serious-SaaS login
// composition (distinct from the old single centered card), built with
// plain flex/grid so it needs no new dependency.
export default function Login() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [isSignUp, setIsSignUp] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Covers every "already authenticated" path landing here: a successful
  // sign-in below re-renders this component once useAuth's session updates
  // (this redirect fires then), but also direct navigation to /login while
  // already signed in, and the Google OAuth redirect completing while this
  // page happened to still be mounted.
  if (!authLoading && user) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    const { data, error: authError } = isSignUp
      ? await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName.trim() } } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (authError) {
      setError(authError.message);
    } else if (isSignUp && !data.session) {
      // Email confirmation is required before a session exists — nothing to
      // redirect to yet.
      setMessage('Check your email to confirm your account, then sign in.');
    } else {
      // Either a sign-in, or a sign-up that got an immediate session
      // (email confirmation disabled) — navigate explicitly rather than
      // waiting on the re-render from the guard above, so this is instant.
      navigate('/', { replace: true });
    }
    setLoading(false);
  }

  async function handleGoogle() {
    setError('');
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (authError) setError(authError.message);
  }

  return (
    <div className="min-h-screen flex">
      {/* Brand panel — hidden below lg, where the form alone carries the
          page (matches this app's own "desktop primary, mobile must still
          work beautifully" requirement). */}
      <div className="hidden lg:flex lg:w-[44%] xl:w-2/5 bg-ink text-white flex-col justify-between p-12 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 w-96 h-96 rounded-full bg-fuchsia-500/10 blur-3xl" />

        <div className="relative flex items-center gap-2.5">
          <span className="flex w-9 h-9 items-center justify-center rounded-lg bg-sidebar-primary text-ink">
            <Sparkles className="w-[18px] h-[18px]" />
          </span>
          <span className="text-base font-semibold tracking-tight">PSEO Agent</span>
        </div>

        <div className="relative">
          <p className="text-3xl font-bold leading-snug tracking-tight mb-8 max-w-sm">
            Programmatic SEO, run by an agent that never stops verifying its own work.
          </p>
          <ul className="space-y-4">
            {PROOF_POINTS.map((p) => (
              <li key={p.text} className="flex items-start gap-3">
                <span className="flex w-7 h-7 shrink-0 items-center justify-center rounded-md bg-white/10">
                  <p.icon className="w-3.5 h-3.5 text-indigo-300" />
                </span>
                <span className="text-sm text-slate-300 leading-relaxed pt-0.5">{p.text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex items-center gap-2 text-xs text-slate-400">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          No page goes live without proof — every publish is independently verified.
        </div>
      </div>

      {/* Form panel */}
      <div className="flex-1 flex items-center justify-center bg-white px-4 sm:px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-2 mb-10 lg:hidden">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-ink text-white">
              <Sparkles className="w-4 h-4" />
            </span>
            <span className="text-lg font-semibold text-slate-900 tracking-tight">PSEO Agent</span>
          </div>

          <h1 className="text-3xl font-bold text-slate-900 tracking-tight mb-1.5">
            {isSignUp ? 'Create your account' : 'Welcome back'}
          </h1>
          <p className="text-sm text-slate-500 mb-8">
            {isSignUp ? 'Start generating PSEO pages in minutes.' : 'Sign in to manage your PSEO strategies.'}
          </p>

          <button
            type="button"
            onClick={handleGoogle}
            className="w-full flex items-center justify-center gap-2 border border-slate-300 rounded-lg py-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 hover:border-slate-400 transition-colors"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3 my-5">
            <div className="h-px bg-slate-200 flex-1" />
            <span className="text-xs text-slate-400">or</span>
            <div className="h-px bg-slate-200 flex-1" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {isSignUp && (
              <input
                placeholder="Your name (optional)"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-lg border-slate-300 text-sm placeholder:text-slate-400 shadow-sm focus:border-accent focus:ring-accent"
              />
            )}
            <input
              type="email"
              required
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border-slate-300 text-sm placeholder:text-slate-400 shadow-sm focus:border-accent focus:ring-accent"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border-slate-300 text-sm placeholder:text-slate-400 shadow-sm focus:border-accent focus:ring-accent"
            />
            {error && <p className="text-sm text-danger">{error}</p>}
            {message && <p className="text-sm text-success">{message}</p>}
            <Button type="submit" loading={loading} fullWidth>
              {isSignUp ? 'Sign up' : 'Sign in'}
            </Button>
          </form>

          <p className="text-sm text-slate-500 text-center mt-6">
            {isSignUp ? 'Already have an account?' : "Don't have an account?"}{' '}
            <button
              type="button"
              onClick={() => {
                setIsSignUp((v) => !v);
                setError('');
                setMessage('');
              }}
              className="text-accent font-medium hover:underline"
            >
              {isSignUp ? 'Sign in' : 'Sign up'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
