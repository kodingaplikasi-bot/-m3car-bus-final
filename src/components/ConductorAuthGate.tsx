import { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck, LogIn, LogOut, ShieldAlert } from 'lucide-react';
import { BUS_BRAND } from '../constants/busConfig.ts';
import { signInWithGoogle, signOutFirebase, subscribeAuth } from '../firebase.ts';
import type { AuthMeResponse } from '../types/bus.ts';

interface ConductorAuthGateProps {
  children: (props: {
    token: string;
    conductorEmail: string;
    assignedRouteIds: string[];
    isAdmin: boolean;
    onLogout: () => void;
  }) => React.ReactNode;
}

export default function ConductorAuthGate({ children }: ConductorAuthGateProps) {
  const [authReady, setAuthReady] = useState(false);
  const [token, setToken] = useState<string>('');
  const [authMe, setAuthMe] = useState<AuthMeResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  const verifyRole = useCallback(async (idToken: string) => {
    setChecking(true);
    setError('');
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const payload = (await res.json().catch(() => ({}))) as AuthMeResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Gagal memverifikasi penugasan kondektur dengan server.');
      }
      setAuthMe(payload);
    } catch (err) {
      setAuthMe(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal memverifikasi penugasan kondektur dengan server.',
      );
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeAuth(async (user) => {
      if (!user) {
        setToken('');
        setAuthMe(null);
        setAuthReady(true);
        return;
      }
      try {
        const tok = await user.getIdToken();
        setToken(tok);
        await verifyRole(tok);
      } catch {
        setToken('');
        setAuthMe(null);
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, [verifyRole]);

  const handleLogin = async () => {
    setError('');
    setChecking(true);
    try {
      const user = await signInWithGoogle();
      const tok = await user.getIdToken();
      setToken(tok);
      await verifyRole(tok);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login Google dibatalkan atau gagal.');
    } finally {
      setChecking(false);
    }
  };

  const handleLogout = async () => {
    await signOutFirebase();
    setToken('');
    setAuthMe(null);
  };

  if (!authReady || checking) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#0B1120] p-6">
        <p className="text-sm text-slate-400">Memverifikasi sesi petugas kondektur...</p>
      </div>
    );
  }

  if (token && authMe?.authenticated && authMe.roles.isConductor && authMe.email) {
    return (
      <>
        {children({
          token,
          conductorEmail: authMe.email,
          assignedRouteIds: authMe.assignedRouteIds,
          isAdmin: authMe.roles.isAdmin,
          onLogout: handleLogout,
        })}
      </>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center bg-[#0B1120] p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3 border-b border-white/10 pb-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
            <ClipboardCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-400">{BUS_BRAND} · Petugas Lapangan</p>
            <h1 className="font-display text-lg font-bold text-white">Masuk Dashboard Kondektur</h1>
          </div>
        </div>

        {token && authMe?.authenticated && !authMe.roles.isConductor ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/60 p-4 space-y-2">
              <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Akun Belum Ditugaskan ke Armada Bus</span>
              </div>
              <p className="text-xs leading-relaxed text-amber-100/90">
                Email <span className="font-mono font-semibold">{authMe.email}</span> belum terdaftar sebagai kondektur aktif. Kondektur hanya dapat melihat perjalanan armada yang ditugaskan kepadanya.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-800 px-4 text-xs font-semibold text-white hover:bg-slate-700"
            >
              <LogOut className="h-4 w-4" />
              <span>Ganti Akun Kondektur</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-slate-300">
              Masuk dengan akun Google yang ditugaskan pada armada bus. Tidak perlu aktivasi daerah atau token. Kelola CEK KODE, pembayaran, dan kursi armada sendiri.
            </p>
            {error && (
              <div className="space-y-2"><p role="alert" className="rounded-xl border border-red-500/40 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200">{error}</p>
              {token&&<button type="button" onClick={()=>void verifyRole(token)} className="w-full rounded-lg bg-slate-800 p-3 text-xs font-bold text-white">COBA LAGI</button>}</div>
            )}
            <button
              type="button"
              onClick={handleLogin}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 text-sm font-bold text-slate-950 hover:bg-orange-400"
            >
              <LogIn className="h-4 w-4" />
              <span>Masuk Kondektur dengan Google</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
