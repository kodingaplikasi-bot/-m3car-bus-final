import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Terjadi gangguan pada aplikasi M3CAR.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('M3CAR ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed.error) {
          friendly = `Akses database ditolak atau gagal (${parsed.operationType || 'operasi'} pada ${parsed.path || 'sistem'}): ${parsed.error}`;
        }
      } catch {
        // Not a JSON FirestoreErrorInfo
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0B1120] p-6 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-[#111827] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-red-400">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h1 className="font-display text-lg font-bold text-white">
                Terjadi Kesalahan Sistem
              </h1>
            </div>
            <p className="text-xs leading-relaxed text-slate-300 break-words">{friendly}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 text-xs font-bold text-slate-950 hover:bg-orange-400"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Muat Ulang Aplikasi</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
