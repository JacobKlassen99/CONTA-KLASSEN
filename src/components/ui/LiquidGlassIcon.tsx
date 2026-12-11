import React from 'react';
import { Check, type LucideIcon } from 'lucide-react';

export type LiquidGlassTone =
  | 'emerald'
  | 'greenDark'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'orange'
  | 'amber'
  | 'red'
  | 'teal'
  | 'slate';

export type LiquidGlassSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const TONE_GRADIENTS: Record<LiquidGlassTone, string> = {
  emerald:
    'bg-gradient-to-b from-[#14B887] via-[#009B70] to-[#007D5A] ring-1 ring-[#006B52]/20',
  greenDark:
    'bg-gradient-to-b from-[#0A9E74] via-[#007B5B] to-[#005B45] ring-1 ring-[#004A38]/25',
  blue:
    'bg-gradient-to-b from-[#3E93EC] via-[#2476D2] to-[#1A5CAD] ring-1 ring-[#164E94]/20',
  indigo:
    'bg-gradient-to-b from-[#697AF0] via-[#4F5FD9] to-[#3B49B5] ring-1 ring-[#2E3A94]/20',
  violet:
    'bg-gradient-to-b from-[#7E7CC2] via-[#6462A6] to-[#4E4C8A] ring-1 ring-[#3D3B73]/25',
  orange:
    'bg-gradient-to-b from-[#F5AE3B] via-[#E89B19] to-[#CC7C0B] ring-1 ring-[#A86207]/20',
  amber:
    'bg-gradient-to-b from-[#F6BE42] via-[#E59D17] to-[#C67F0A] ring-1 ring-[#A26507]/20',
  red:
    'bg-gradient-to-b from-[#EF6262] via-[#DC4545] to-[#BD2F2F] ring-1 ring-[#992222]/20',
  teal:
    'bg-gradient-to-b from-[#23B5B6] via-[#129396] to-[#0B7377] ring-1 ring-[#085B5E]/20',
  slate:
    'bg-gradient-to-b from-[#8193A8] via-[#627388] to-[#4A5A6E] ring-1 ring-[#384657]/20',
};

const SIZE_STYLES: Record<
  LiquidGlassSize,
  { container: string; icon: string; sheen: string }
> = {
  xs: {
    container: 'h-6 w-6 rounded-[7px]',
    icon: 'h-3.5 w-3.5 stroke-[2.15]',
    sheen: 'rounded-t-[6.5px]',
  },
  sm: {
    container: 'h-7 w-7 rounded-[8.5px]',
    icon: 'h-3.5 w-3.5 stroke-[2.15]',
    sheen: 'rounded-t-[8px]',
  },
  md: {
    container: 'h-8 w-8 rounded-[9.5px]',
    icon: 'h-[17px] w-[17px] stroke-[2.1]',
    sheen: 'rounded-t-[9px]',
  },
  lg: {
    container: 'h-10 w-10 rounded-[12.5px]',
    icon: 'h-5 w-5 stroke-[2.1]',
    sheen: 'rounded-t-[11.5px]',
  },
  xl: {
    container: 'h-14 w-14 rounded-[17px]',
    icon: 'h-7 w-7 stroke-[2.2]',
    sheen: 'rounded-t-[16px]',
  },
};

export interface LiquidGlassIconProps {
  icon: LucideIcon;
  tone?: LiquidGlassTone;
  size?: LiquidGlassSize;
  className?: string;
  iconClassName?: string;
  muted?: boolean;
}

/**
 * Unified iOS 27 Liquid Glass squircle icon badge.
 * Uses layered gradient + crisp top specular sheen + subtle luminous inner rim
 * without GPU-heavy backdrop-filter animations so lists stay 60fps on iPhone.
 */
export const LiquidGlassIcon: React.FC<LiquidGlassIconProps> = ({
  icon: Icon,
  tone = 'emerald',
  size = 'md',
  className = '',
  iconClassName = '',
  muted = false,
}) => {
  const s = SIZE_STYLES[size];
  const gradient = TONE_GRADIENTS[tone];

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden select-none ${
        s.container
      } ${gradient} shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.52),inset_0_-1px_1px_rgba(15,23,42,0.16),0_2px_6px_-1px_rgba(15,23,42,0.18)] ${
        muted ? 'opacity-55' : ''
      } ${className}`}
    >
      {/* Top luminous glass specular highlight */}
      <span
        className={`pointer-events-none absolute inset-x-[1px] top-[1px] h-[48%] ${s.sheen} bg-gradient-to-b from-white/42 via-white/14 to-transparent`}
      />
      {/* Subtle bottom rim catchlight */}
      <span className="pointer-events-none absolute inset-x-[22%] bottom-[1px] h-[1px] rounded-full bg-white/25" />
      <Icon
        className={`relative z-[1] text-white drop-shadow-[0_1px_1px_rgba(15,23,42,0.2)] ${s.icon} ${iconClassName}`}
      />
    </span>
  );
};

/** Maps legacy Tailwind bg classes (from SettingsIconTile callers) to LiquidGlassTone. */
export function inferToneFromBg(bg?: string): LiquidGlassTone {
  if (!bg) return 'emerald';
  const normalized = bg.toLowerCase();
  if (normalized.includes('#006b52') || normalized.includes('emerald-7') || normalized.includes('emerald-8')) {
    return 'greenDark';
  }
  if (normalized.includes('#009b70') || normalized.includes('emerald') || normalized.includes('green')) {
    return 'emerald';
  }
  if (normalized.includes('#dc4545') || normalized.includes('red') || normalized.includes('rose')) {
    return 'red';
  }
  if (normalized.includes('#e89b19') || normalized.includes('amber')) {
    return 'amber';
  }
  if (normalized.includes('orange')) {
    return 'orange';
  }
  if (normalized.includes('#6462a6') || normalized.includes('#7856cf') || normalized.includes('violet') || normalized.includes('purple')) {
    return 'violet';
  }
  if (normalized.includes('indigo')) {
    return 'indigo';
  }
  if (normalized.includes('teal') || normalized.includes('cyan')) {
    return 'teal';
  }
  if (normalized.includes('#2476d2') || normalized.includes('blue') || normalized.includes('sky')) {
    return 'blue';
  }
  if (normalized.includes('slate') || normalized.includes('gray') || normalized.includes('zinc')) {
    return 'slate';
  }
  return 'emerald';
}

export interface SuccessConfirmationMeta {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}

export interface SuccessConfirmationPanelProps {
  title: string;
  subtitle?: string;
  meta?: SuccessConfirmationMeta[];
  actionLabel: string;
  onAction: () => void;
  secondaryAction?: React.ReactNode;
  tone?: LiquidGlassTone;
  icon?: LucideIcon;
}

/**
 * Uniform iOS 27 / macOS clean confirmation screen used across Backup download,
 * Drive backup, Exchange rate applied, PIN update, etc.
 */
export const SuccessConfirmationPanel: React.FC<SuccessConfirmationPanelProps> = ({
  title,
  subtitle,
  meta,
  actionLabel,
  onAction,
  secondaryAction,
  tone = 'emerald',
  icon = Check,
}) => {
  return (
    <div className="flex flex-col items-center text-center py-2 space-y-4">
      <LiquidGlassIcon icon={icon} tone={tone} size="xl" />
      <div className="space-y-1 max-w-sm">
        <h4 className="text-[18px] font-bold tracking-tight text-slate-900">{title}</h4>
        {subtitle && (
          <p className="text-[13.5px] text-slate-600 leading-relaxed">{subtitle}</p>
        )}
      </div>

      {meta && meta.length > 0 && (
        <div className="w-full rounded-[16px] border border-slate-200/85 bg-[#F7FAF8] divide-y divide-slate-200/70 text-left overflow-hidden">
          {meta.map((item, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex flex-col gap-0.5">
              <span className="text-[11.5px] font-medium text-slate-500">{item.label}</span>
              <span
                className={`text-[13.5px] font-semibold text-slate-900 break-all ${
                  item.mono ? 'font-mono text-[12.5px]' : ''
                }`}
              >
                {item.value}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="w-full space-y-2.5 pt-1">
        {secondaryAction}
        <button
          type="button"
          onClick={onAction}
          className="w-full inline-flex items-center justify-center rounded-[14px] bg-[#009B70] hover:bg-[#006B52] active:scale-[0.99] px-4 py-3 min-h-[46px] text-[15px] font-semibold text-white shadow-sm transition-all cursor-pointer"
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
};
