import React, { useLayoutEffect, useRef } from 'react';
import type { CurrencyCode } from '../types/accounting';
import { formatMonetaryBlur, formatMonetaryLive } from '../utils/monetaryInput';

interface MonetaryInputProps {
  id?: string;
  value: string;
  onChange: (formattedValue: string) => void;
  currency: CurrencyCode | string;
  placeholder?: string;
  helperText?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  prominent?: boolean;
  ariaLabel?: string;
}

export const MonetaryInput: React.FC<MonetaryInputProps> = ({
  id,
  value,
  onChange,
  currency,
  placeholder = '0,00',
  helperText,
  disabled = false,
  required = false,
  autoFocus = false,
  prominent = true,
  ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (pendingCursorRef.current !== null && inputRef.current) {
      const pos = Math.max(0, Math.min(pendingCursorRef.current, inputRef.current.value.length));
      try {
        inputRef.current.setSelectionRange(pos, pos);
      } catch {
        // Ignore on unsupported input types
      }
      pendingCursorRef.current = null;
    }
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Allow smooth backspace across thousands separator '.'
    if (e.key === 'Backspace' && inputRef.current) {
      const start = inputRef.current.selectionStart;
      const end = inputRef.current.selectionEnd;
      if (start !== null && end !== null && start === end && start > 1 && value[start - 1] === '.') {
        e.preventDefault();
        const nextRaw = value.slice(0, start - 2) + value.slice(start);
        const { formatted, cursor } = formatMonetaryLive(nextRaw, start - 2);
        pendingCursorRef.current = cursor;
        onChange(formatted);
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;
    const { formatted, cursor } = formatMonetaryLive(raw, caret);
    pendingCursorRef.current = cursor;
    onChange(formatted);
  };

  const handleBlur = () => {
    if (!value) return;
    const normalized = formatMonetaryBlur(value);
    if (normalized !== value) {
      onChange(normalized);
    }
  };

  return (
    <div>
      <div
        className={`relative flex items-center rounded-xl bg-white transition-colors ${
          prominent
            ? 'border-2 border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/20'
            : 'border border-slate-300 focus-within:border-emerald-600'
        } ${disabled ? 'opacity-60 bg-slate-50' : ''}`}
      >
        <span
          aria-hidden="true"
          className={`select-none font-mono font-bold shrink-0 pl-3.5 pr-2 ${
            prominent ? 'text-sm sm:text-base text-emerald-700' : 'text-xs text-slate-500'
          }`}
        >
          {currency}
        </span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={ariaLabel}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          autoFocus={autoFocus}
          className={`w-full bg-transparent pr-3.5 text-right font-mono tabular-nums text-slate-900 placeholder:text-slate-300 focus:outline-none ${
            prominent
              ? 'py-2.5 text-lg sm:text-xl font-bold tracking-tight min-h-[48px]'
              : 'py-2 text-sm font-semibold min-h-[38px]'
          }`}
        />
      </div>
      {helperText && (
        <p className="mt-1 text-[11px] text-slate-500">{helperText}</p>
      )}
    </div>
  );
};
