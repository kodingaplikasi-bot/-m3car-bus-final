import { useCallback, useEffect, useState } from 'react';
import { LogIn, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { ADMIN_BRAND, CENTRAL_ADMIN_EMAIL } from '../constants/busConfig.ts';
import { signInWithGoogle, signOutFirebase, subscribeAuth } from '../firebase.ts';
import type { AuthMeResponse } from '../types/bus.ts';

interface AdminAuthGateProps {
  children: (props: { token: string; adminEmail: string; onLogout: () => void }) => React.ReactNode;
}

export default function AdminAuthGate({ children }: AdminAuthGateProps) {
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
        throw new Error(payload.error || 'Gagal memverifikasi otorisasi Administrator Pusat.');
      }
      setAuthMe(payload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memverifikasi otorisasi Administrator Pusat.',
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
        <p className="text-sm text-slate-400">Memeriksa otorisasi Firebase {ADMIN_BRAND}...</p>
      </div>
    );
  }

  if (token && authMe?.authenticated && authMe.roles.isAdmin && authMe.email) {
    return <>{children({ token, adminEmail: authMe.email, onLogout: handleLogout })}</>;
  }

  return (
    <div className="flex flex-1 items-center justify-center bg-[#0B1120] p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3 border-b border-white/10 pb-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-400">Pusat Kendali Utama Ekosistem</p>
            <h1 className="font-display text-lg font-bold text-white">{ADMIN_BRAND}</h1>
          </div>
        </div>

        {token && authMe?.authenticated && !authMe.roles.isAdmin ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-red-500/40 bg-red-950/60 p-4 space-y-2">
              <div className="flex items-center gap-2 text-red-300 text-xs font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Akses Ditolak — Bukan Administrator Pusat</span>
              </div>
              <p className="text-xs leading-relaxed text-red-100/90">
                Akun <span className="font-mono font-semibold">{authMe.email}</span> tidak memiliki wewenang Administrator Utama. Hanya akun resmi pusat (<span className="font-mono">{CENTRAL_ADMIN_EMAIL}</span>) yang dapat membuka {ADMIN_BRAND}.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-800 px-4 text-xs font-semibold text-white hover:bg-slate-700"
            >
              <LogOut className="h-4 w-4" />
              <span>Keluar & Ganti Akun Admin</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-slate-300">
              Masuk dengan akun Google Administrator Pusat untuk mengendalikan seluruh rute, armada bus, tarif, QR pembayaran, pemeriksaan & pemulihan transaksi, laporan PDF, serta keamanan ekosistem M3CAR.
            </p>
            {error && (
              <p role="alert" className="rounded-xl border border-red-500/40 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={handleLogin}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 text-sm font-bold text-slate-950 hover:bg-orange-400"
            >
              <LogIn className="h-4 w-4" />
              <span>Masuk dengan Google ke {ADMIN_BRAND}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
