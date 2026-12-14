import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, AlertTriangle, X, Upload, FileText } from 'lucide-react';
import { useI18n } from '../../i18n/translations';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-5 border-b border-slate-200">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function MetricStrip({
  items,
}: {
  items: Array<{
    label: string;
    value: string;
    subtext?: string;
    tone?: 'neutral' | 'positive' | 'negative' | 'warning';
  }>;
}) {
  const toneClass = (tone?: string) => {
    if (tone === 'positive') return 'text-emerald-700';
    if (tone === 'negative') return 'text-red-700';
    if (tone === 'warning') return 'text-amber-700';
    return 'text-slate-900';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
      {items.map((item) => (
        <div key={item.label} className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">{item.label}</div>
          <div className={`mt-1.5 text-xl font-semibold tabular-nums ${toneClass(item.tone)}`}>
            {item.value}
          </div>
          {item.subtext && <div className="mt-1 text-xs text-slate-500">{item.subtext}</div>}
        </div>
      ))}
    </div>
  );
}

/**
 * Clean unboxed semantic status text (zero-pill discipline: never candy capsules, always paired text + tone).
 */
export function StatusText({ status }: { status: string }) {
  const { t } = useI18n();
  const normalized = status.toUpperCase();
  let color = 'text-slate-700';
  let label = status;

  if (normalized === 'ACTIVE' || normalized === 'POSTED') {
    color = 'text-emerald-700';
    label = normalized === 'ACTIVE' ? t('common.active') : t('common.posted');
  } else if (normalized === 'COMPLETED') {
    color = 'text-teal-700';
    label = t('common.completed');
  } else if (normalized === 'ARCHIVED' || normalized === 'INACTIVE') {
    color = 'text-slate-500';
    label = normalized === 'ARCHIVED' ? t('common.archived') : t('common.inactive');
  } else if (normalized === 'VOIDED') {
    color = 'text-red-700 line-through';
    label = t('common.voided');
  }

  return <span className={`text-xs font-medium ${color}`}>{label}</span>;
}

export function AlertNotice({
  type,
  message,
  onDismiss,
}: {
  type: 'error' | 'success' | 'warning' | 'info';
  message: string;
  onDismiss?: () => void;
}) {
  const styles = {
    error: 'bg-red-50 border-red-200 text-red-800',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    info: 'bg-teal-50 border-teal-200 text-teal-900',
  }[type];

  const Icon =
    type === 'error' ? AlertCircle : type === 'success' ? CheckCircle2 : AlertTriangle;

  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 px-4 py-3 text-sm border rounded-lg ${styles}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="p-0.5 rounded hover:bg-black/5 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function ModalDialog({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`w-full ${maxWidth} bg-white border border-slate-200 rounded-lg shadow-lg`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg py-12 px-6 text-center">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingPanel({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
      {label || t('common.loading')}
    </div>
  );
}

export interface PendingReceiptFile {
  originalFilename: string;
  contentType: string;
  dataBase64: string;
  fileSize: number;
}

export function ReceiptUploadField({
  value,
  onChange,
}: {
  value: PendingReceiptFile | null;
  onChange: (file: PendingReceiptFile | null) => void;
}) {
  const { t } = useI18n();
  const [fileError, setFileError] = React.useState<string | null>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFileError(null);
    if (!file) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setFileError('Only JPEG, PNG, WebP images and PDF files are supported.');
      e.target.value = '';
      onChange(null);
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setFileError('File exceeds the 4 MB maximum size limit. Please compress or resize the receipt.');
      e.target.value = '';
      onChange(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      onChange({
        originalFilename: file.name,
        contentType: file.type,
        dataBase64: base64,
        fileSize: file.size,
      });
    };
    reader.readAsDataURL(file);
  };

  return (
    <div>
      <label className="block text-sm font-medium text-slate-700 mb-1.5">
        {t('common.receipt')} <span className="text-slate-400 font-normal">(JPEG, PNG, WebP, PDF · max 4 MB)</span>
      </label>
      {fileError && (
        <p role="alert" className="mb-2 text-xs font-medium text-red-700">
          {fileError}
        </p>
      )}
      {value ? (
        <div className="flex items-center justify-between gap-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md text-sm">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="truncate text-slate-800">{value.originalFilename}</span>
            <span className="text-xs text-slate-500 shrink-0">
              ({Math.round(value.fileSize / 1024)} KB)
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-xs font-medium text-red-700 hover:underline shrink-0"
          >
            Remove
          </button>
        </div>
      ) : (
        <label className="flex items-center justify-center gap-2 px-4 py-2.5 border border-dashed border-slate-300 rounded-md text-sm text-slate-600 hover:border-teal-600 hover:text-teal-700 cursor-pointer bg-white">
          <Upload className="w-4 h-4" />
          <span>Choose receipt image or PDF</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleFile}
            className="sr-only"
          />
        </label>
      )}
    </div>
  );
}
