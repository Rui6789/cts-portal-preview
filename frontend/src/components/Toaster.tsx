import { useI18n } from '../lib/i18n';
import { useToasts } from '../lib/toast';

export default function Toaster() {
  const { t } = useI18n();
  const toasts = useToasts();
  if (toasts.length === 0) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className={`toast toast--${toast.tone}`} key={toast.id}>
          <span className="toast__dot" aria-hidden="true" />
          <span>{t(toast.message)}</span>
        </div>
      ))}
    </div>
  );
}
