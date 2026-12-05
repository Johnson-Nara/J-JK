import { AlertCircle, CheckCircle2, Clock, FileEdit } from 'lucide-react';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'violet' | 'amber' | 'green' | 'red';

const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'text-slate-600',
  violet: 'text-violet-700',
  amber: 'text-amber-700',
  green: 'text-emerald-700',
  red: 'text-red-700',
};

export function StatusText({
  label,
  tone = 'neutral',
  className,
}: {
  label: string;
  tone?: Tone;
  className?: string;
}) {
  const Icon =
    tone === 'green'
      ? CheckCircle2
      : tone === 'red'
        ? AlertCircle
        : tone === 'amber'
          ? Clock
          : FileEdit;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0',
        TONE_CLASSES[tone],
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
