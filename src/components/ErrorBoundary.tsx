import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface ErrorFallbackProps {
  message: string;
  onReset: () => void;
}

const ErrorFallbackUI: React.FC<ErrorFallbackProps> = ({ message, onReset }) => {
  const { isKm, tr } = useLanguage();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-rose-500/40 bg-slate-900/90 p-6 space-y-4 shadow-2xl">
        <div className="flex items-center gap-3 text-rose-400">
          <AlertTriangle className="w-6 h-6 shrink-0" />
          <h2 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
            {tr('Workbench Recovery Notice', 'សេចក្តីជូនដំណឹងអំពីការស្ដារប្រព័ន្ធ')}
          </h2>
        </div>

        <p className={`text-xs text-slate-300 leading-relaxed ${isKm ? 'font-khmer' : ''}`}>
          {tr(
            'An unexpected application or database permission error occurred. You can reset the view below.',
            'មានកំហុសកម្មវិធី ឬសិទ្ធិមូលដ្ឋានទិន្នន័យកើតឡើងដោយមិនបានរំពឹងទុក។ អ្នកអាចផ្ទុកឡើងវិញនៅខាងក្រោម។'
          )}
        </p>

        <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-rose-300 break-all max-h-32 overflow-y-auto">
          {message}
        </div>

        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{tr('Reload Workbench', 'ផ្ទុកមន្ទីរពិសោធន៍ឡើងវិញ')}</span>
        </button>
      </div>
    </div>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unknown error'
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorFallbackUI
          message={this.state.errorMessage}
          onReset={() => this.setState({ hasError: false, errorMessage: '' })}
        />
      );
    }
    return this.props.children;
  }
}
