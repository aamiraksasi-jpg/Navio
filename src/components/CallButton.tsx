import { Phone } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface CallButtonProps {
  number: string;
  label?: string;
  size?: 'sm' | 'md';
}

/** Small modern dialer button beside every displayed phone number. */
export function CallButton({ number, label, size = 'sm' }: CallButtonProps) {
  const { tr } = useLanguage();
  const dim = size === 'sm' ? 'w-8 h-8' : 'w-9 h-9';
  return (
    <a
      href={`tel:${number}`}
      className={`${dim} shrink-0 inline-flex items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 active:scale-90 active:bg-emerald-500/30 transition-all`}
      aria-label={label ? tr(`اتصال بـ ${label}`, `Appeler ${label}`) : tr('اتصال', 'Appeler')}
    >
      <Phone size={size === 'sm' ? 14 : 16} />
    </a>
  );
}

export function PhoneNumberRow({ number, tint = 'default' }: { number: string; tint?: 'default' | 'muted' }) {
  return (
    <div className="inline-flex items-center gap-2">
      <span
        dir="ltr"
        className={`inline-flex items-center text-xs font-bold rounded-lg px-2.5 py-1.5 border ${
          tint === 'muted'
            ? 'bg-navy-700 border-navy-600 text-gray-300'
            : 'bg-navy-700/80 border-navy-600 text-gray-200'
        }`}
      >
        {number}
      </span>
      <CallButton number={number} />
    </div>
  );
}
