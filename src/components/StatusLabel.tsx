import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { FindingSeverity, Verdict } from '../types/report';

interface StatusLabelProps {
  status: Verdict | FindingSeverity;
  compact?: boolean;
  size?: 'xs' | 'sm';
}

export function StatusLabel({ status, compact = false, size = 'xs' }: StatusLabelProps) {
  const textSize = size === 'sm' ? 'text-xs' : 'text-[11px]';
  const iconSize = size === 'sm' ? 'h-4 w-4' : 'h-3.5 w-3.5';

  if (status === 'BLOCK') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-mono ${textSize} font-medium tracking-wide text-red-700 dark:text-[#E56B6F] whitespace-nowrap`}
      >
        <ShieldAlert className={`${iconSize} shrink-0 text-red-600 dark:text-[#DC5C60]`} aria-hidden="true" />
        <span>{compact ? 'Block' : 'BLOCK'}</span>
      </span>
    );
  }
  if (status === 'ADVISORY') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-mono ${textSize} font-medium tracking-wide text-amber-700 dark:text-[#D9A04A] whitespace-nowrap`}
      >
        <AlertTriangle className={`${iconSize} shrink-0 text-amber-600 dark:text-[#D1963E]`} aria-hidden="true" />
        <span>{compact ? 'Advisory' : 'ADVISORY'}</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono ${textSize} font-medium tracking-wide text-emerald-700 dark:text-[#49B983] whitespace-nowrap`}
    >
      <CheckCircle2 className={`${iconSize} shrink-0 text-emerald-600 dark:text-[#3FA876]`} aria-hidden="true" />
      <span>{compact ? 'Pass' : 'PASS'}</span>
    </span>
  );
}
