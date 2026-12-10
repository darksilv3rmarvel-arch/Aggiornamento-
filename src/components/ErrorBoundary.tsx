import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Errore imprevisto dell’applicazione.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('NOVA ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0F19] text-[#EDF1FA] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/10 bg-[#121826] p-6 space-y-4 text-center">
            <AlertTriangle className="h-10 w-10 text-amber-400 mx-auto" />
            <h1 className="text-lg font-semibold">Si è verificato un errore in NOVA</h1>
            <p className="text-xs text-[#9BAAC4] break-words line-clamp-4">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Ricarica applicazione</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
