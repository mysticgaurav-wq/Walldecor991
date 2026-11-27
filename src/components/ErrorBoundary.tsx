import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';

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

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: extractFriendlyErrorMessage(error),
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('WALLDECOR99 ErrorBoundary caught error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF8F2] text-[#292929] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-3xl border border-[#E8E2D8] p-7 text-center space-y-4 shadow-[0_12px_32px_rgba(41,41,41,0.06)]">
            <div className="w-12 h-12 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-[#8C6D3F]" />
            </div>
            <h1 className="font-display text-lg font-semibold text-[#292929]">
              Something interrupted your session
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/70 leading-relaxed">
              {this.state.message || 'An unexpected application or database error occurred.'}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 text-[#C5A574]" />
              Reload WALLDECOR99
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
