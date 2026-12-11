/**
 * The one button recipe for WICARS. `Button`, `IconButton`, `modalButton`, `TableActionButton`
 * and the page-level constants all build on this, so heights, radius, focus and disabled states
 * match everywhere. CSS-styled buttons read the same values from the `--btn-*` tokens in index.css.
 * See docs/button-standardization.md for when to use each variant.
 */

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'dangerSoft'
  | 'success'
  | 'successSoft'
  | 'accentSoft'
  | 'warning'
  | 'ghost'
  | 'onDark'
  | 'onDarkMuted'
  // Table row actions only.
  | 'neutralTint'
  | 'infoTint'
  | 'accentTint'
  | 'successTint'
  | 'warningTint'
  | 'dangerTint';

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

/** Shared by every button: layout, focus ring, press feedback and a disabled state that never looks active. */
const BASE =
  'inline-flex shrink-0 cursor-pointer select-none items-center justify-center whitespace-nowrap border font-semibold ' +
  'transition-[background-color,border-color,color,box-shadow] motion-safe:duration-[var(--motion-control)] motion-reduce:transition-none ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C9952A] focus-visible:ring-offset-2 ' +
  'disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:shadow-none';

const SIZES: Record<ButtonSize, string> = {
  // Compact table cells only.
  xs: 'h-6 gap-1 rounded-md px-2 text-[11px]',
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-xs',
  md: 'h-9 gap-2 rounded-lg px-3.5 text-[13px]',
  lg: 'h-10 gap-2 rounded-lg px-4 text-sm',
};

const ICON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-6 w-6 rounded-md',
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-9 w-9 rounded-lg',
  lg: 'h-10 w-10 rounded-lg',
};

export const NEUTRAL_TINT_COLORS =
  'border-[#C9B9AB] bg-[#EDE6DF] text-[#2E2420] hover:border-[#B3A091] hover:bg-[#E3D8CE]';

export const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-[var(--btn-primary)] bg-[var(--btn-primary)] text-white shadow-sm hover:border-[#640d14] hover:bg-[#640d14] active:border-[#34070a] active:bg-[#34070a]',
  secondary:
    'border-slate-300 bg-white text-slate-800 shadow-sm hover:border-slate-400 hover:bg-slate-100 active:bg-slate-200',
  danger:
    'border-red-600 bg-red-600 text-white shadow-sm hover:border-red-700 hover:bg-red-700 active:border-red-800 active:bg-red-800',
  dangerSoft:
    'border-red-300 bg-white text-red-700 shadow-sm hover:border-red-400 hover:bg-red-50 active:bg-red-100',
  success:
    'border-emerald-700 bg-emerald-700 text-white shadow-sm hover:border-emerald-800 hover:bg-emerald-800 active:border-emerald-900 active:bg-emerald-900',
  successSoft:
    'border-emerald-300 bg-emerald-50 text-emerald-800 shadow-sm hover:border-emerald-400 hover:bg-emerald-100 active:bg-emerald-200',
  // Light maroon fill: Edit and other "change this" actions that should stand out from neutral ones.
  accentSoft:
    'border-[#4e0a10]/30 bg-[#F6ECEC] text-[#4e0a10] shadow-sm hover:border-[#4e0a10]/50 hover:bg-[#EEDCDD] active:bg-[#E5CDCF]',
  // White text on #F5A623 fails contrast, so warning uses a dark brown label.
  warning:
    'border-[#F5A623] bg-[#F5A623] text-[#3b2405] shadow-sm hover:border-[#E0941A] hover:bg-[#E0941A] active:border-[#C98212] active:bg-[#C98212]',
  ghost:
    'border-transparent bg-transparent text-[#4e0a10] hover:bg-[#4e0a10]/[0.07] active:bg-[#4e0a10]/[0.12] disabled:border-transparent disabled:bg-transparent',
  // For maroon headers: a solid white button instead of a translucent white wash.
  onDark:
    'border-white bg-white text-[#4e0a10] shadow-sm hover:border-[#F7EFE6] hover:bg-[#F7EFE6] active:bg-[#EADCCB] focus-visible:ring-offset-[#4e0a10]',
  // Secondary controls on maroon (close, view toggles): a solid lighter maroon with a light edge.
  onDarkMuted:
    'border-white/40 bg-[#6b1a24] text-white shadow-sm hover:border-white/70 hover:bg-[#7f2532] active:bg-[#5a1219] focus-visible:ring-offset-[#4e0a10] disabled:border-white/20 disabled:bg-[#5a1219] disabled:text-white/45',

  // Table row actions only: every one has a solid colored fill so it reads as a button inside a row.
  neutralTint:
    `${NEUTRAL_TINT_COLORS} shadow-sm active:bg-[#D8CABD]`,
  infoTint:
    'border-sky-300 bg-sky-100 text-sky-800 shadow-sm hover:border-sky-400 hover:bg-sky-200 active:bg-sky-300',
  accentTint:
    'border-[#D7B4B8] bg-[#F3E3E4] text-[#4e0a10] shadow-sm hover:border-[#C3959A] hover:bg-[#EAD2D4] active:bg-[#E0C1C4]',
  successTint:
    'border-emerald-300 bg-emerald-100 text-emerald-800 shadow-sm hover:border-emerald-400 hover:bg-emerald-200 active:bg-emerald-300',
  warningTint:
    'border-amber-300 bg-amber-100 text-amber-900 shadow-sm hover:border-amber-400 hover:bg-amber-200 active:bg-amber-300',
  dangerTint:
    'border-red-300 bg-red-100 text-red-800 shadow-sm hover:border-red-400 hover:bg-red-200 active:bg-red-300',
};

interface ButtonClassOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Square, icon-only button at the same height as the text button of that size. */
  iconOnly?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function buttonClass({
  variant = 'secondary',
  size = 'md',
  iconOnly = false,
  fullWidth = false,
  className = '',
}: ButtonClassOptions = {}): string {
  return [
    BASE,
    iconOnly ? ICON_SIZES[size] : SIZES[size],
    BUTTON_VARIANTS[variant],
    fullWidth ? 'w-full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
}
