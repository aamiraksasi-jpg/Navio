import { Signal } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  formatSignalDbm,
  formatSignalDelta,
  getSignalStyle,
  getSignalSummary,
} from '../lib/signalAndWait';
import type { Fault } from '../lib/types';

export function SignalBadge({
  fault,
  valueOverride,
  compact = false,
  showDelta = true,
}: {
  fault?: Pick<Fault, 'signalDbm' | 'signalHistory'>;
  valueOverride?: number;
  compact?: boolean;
  showDelta?: boolean;
}) {
  const { lang } = useLanguage();
  const summary = fault ? getSignalSummary(fault) : null;
  const dbm = valueOverride !== undefined ? valueOverride : summary?.latest;
  if (typeof dbm !== 'number' || !Number.isFinite(dbm)) return null;

  const style = getSignalStyle(dbm);
  const label = lang === 'fr' ? style.labelFr : style.labelAr;
  const delta = valueOverride === undefined && showDelta ? summary?.delta ?? null : null;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-bold tabular-nums shrink-0 ${
        compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
      }`}
      style={{
        color: style.textColor,
        backgroundColor: style.bgColor,
        borderColor: style.borderColor,
      }}
    >
      <Signal size={compact ? 10 : 12} className="shrink-0" />
      <span dir="ltr">{formatSignalDbm(dbm)} dBm</span>
      <span className="opacity-70">·</span>
      <span>{label}</span>
      {delta !== null && delta !== 0 && (
        <span
          dir="ltr"
          className={`ms-0.5 text-[9px] font-extrabold ${
            delta > 0 ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          ({formatSignalDelta(delta)})
        </span>
      )}
    </span>
  );
}
