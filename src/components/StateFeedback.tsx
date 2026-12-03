import React from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export const TableLoadingSkeleton: React.FC<{ rows?: number; cols?: number }> = ({
  rows = 6,
  cols = 5,
}) => {
  return (
    <div className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-2.5 flex gap-3">
        {Array.from({ length: cols }).map((_, idx) => (
          <div key={idx} className="h-3 flex-1 rounded bg-slate-200 animate-pulse" />
        ))}
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="px-3 py-2.5 flex gap-3">
            {Array.from({ length: cols }).map((_, cIdx) => (
              <div
                key={cIdx}
                className={`h-3 flex-1 rounded bg-slate-100 animate-pulse ${
                  cIdx === cols - 1 ? 'max-w-[90px]' : ''
                }`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

export const EmptyStateBox: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-5 py-10 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400">
        <Inbox className="h-5 w-5" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 mx-auto max-w-md text-xs text-slate-500 leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};

export const ErrorStateBox: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50/60 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-xs font-semibold text-red-900">{t.common.errorTitle}</p>
          <p className="mt-0.5 text-xs text-red-700">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{t.common.retry}</span>
        </button>
      )}
    </div>
  );
};
