export interface LiveMonetaryFormatResult {
  formatted: string;
  cursor: number;
}

function addThousandsDots(intDigits: string): string {
  if (!intDigits) return '';
  return intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function normalizeRawInput(raw: string): {
  negative: boolean;
  intDigits: string;
  hasDecimal: boolean;
  decDigits: string;
  decimalChar: ',' | '.' | null;
} {
  const trimmed = raw.trim();
  const negative = trimmed.startsWith('-');

  // Detect whether a single dot should be treated as decimal (e.g. pasted "10921.97" or numpad ".")
  const hasComma = trimmed.includes(',');
  const dotMatches = trimmed.match(/\./g);
  const dotCount = dotMatches ? dotMatches.length : 0;

  let decimalChar: ',' | '.' | null = null;
  if (hasComma) {
    decimalChar = ',';
  } else if (dotCount === 1) {
    const dotIdx = trimmed.indexOf('.');
    const afterDot = trimmed.slice(dotIdx + 1).replace(/\D/g, '');
    // Treat a single dot as decimal if followed by 0, 1, or 2 digits (not 3, which is thousands)
    if (afterDot.length <= 2) {
      decimalChar = '.';
    }
  }

  let intPartRaw = trimmed;
  let decPartRaw = '';
  let hasDecimal = false;

  if (decimalChar) {
    const idx = trimmed.indexOf(decimalChar);
    intPartRaw = trimmed.slice(0, idx);
    decPartRaw = trimmed.slice(idx + 1);
    hasDecimal = true;
  }

  let intDigits = intPartRaw.replace(/\D/g, '');
  // Strip redundant leading zeros unless the integer part is just "0"
  if (intDigits.length > 1) {
    intDigits = intDigits.replace(/^0+/, '') || '0';
  }
  const decDigits = decPartRaw.replace(/\D/g, '').slice(0, 2);

  if (hasDecimal && intDigits.length === 0) {
    intDigits = '0';
  }

  return { negative, intDigits, hasDecimal, decDigits, decimalChar };
}

/**
 * Formats user input progressively with '.' thousands separator, ',' decimal separator,
 * up to 2 decimal places, and optional leading '-' sign, while preserving caret position.
 */
export function formatMonetaryLive(raw: string, cursorPos?: number): LiveMonetaryFormatResult {
  if (!raw) {
    return { formatted: '', cursor: 0 };
  }

  const effectiveCursor = cursorPos === undefined ? raw.length : Math.max(0, Math.min(cursorPos, raw.length));
  const { negative, intDigits, hasDecimal, decDigits, decimalChar } = normalizeRawInput(raw);

  // Allow user to type lone "-" before entering digits
  if (negative && !intDigits && !hasDecimal) {
    return { formatted: '-', cursor: 1 };
  }

  if (!intDigits && !hasDecimal) {
    return { formatted: '', cursor: 0 };
  }

  const formattedInt = addThousandsDots(intDigits);
  const formatted = `${negative ? '-' : ''}${formattedInt}${hasDecimal ? `,${decDigits}` : ''}`;

  // Compute meaningful token count before caret in raw input:
  // meaningful tokens are leading '-', digits, and the active decimal separator.
  const leftRaw = raw.slice(0, effectiveCursor);
  let meaningfulBefore = 0;
  let seenDecimal = false;
  let seenFirstNonZeroDigit = false;
  let intDigitCountBefore = 0;
  let leadingZerosDropped = 0;

  // Count leading zeros dropped from int part if any
  const rawIntSection = decimalChar ? raw.slice(0, raw.indexOf(decimalChar)) : raw;
  const rawIntDigits = rawIntSection.replace(/\D/g, '');
  if (rawIntDigits.length > 1) {
    const stripped = rawIntDigits.replace(/^0+/, '') || '0';
    leadingZerosDropped = rawIntDigits.length - stripped.length;
  }

  for (let i = 0; i < leftRaw.length; i++) {
    const ch = leftRaw[i];
    if (ch === '-' && i === raw.indexOf('-')) {
      meaningfulBefore += 1;
    } else if (decimalChar && ch === decimalChar && !seenDecimal) {
      seenDecimal = true;
      // If user typed ",5" without leading "0", normalized adds "0" before ","
      if (rawIntDigits.length === 0) {
        meaningfulBefore += 1;
      }
      meaningfulBefore += 1;
    } else if (ch >= '0' && ch <= '9') {
      if (!seenDecimal) {
        intDigitCountBefore += 1;
        if (!seenFirstNonZeroDigit && intDigitCountBefore <= leadingZerosDropped) {
          continue;
        }
        seenFirstNonZeroDigit = true;
        meaningfulBefore += 1;
      } else {
        meaningfulBefore += 1;
      }
    }
  }

  // Map meaningful token count back to caret index in formatted string
  let seenTokens = 0;
  let nextCursor = formatted.length;
  if (meaningfulBefore === 0) {
    nextCursor = 0;
  } else {
    for (let i = 0; i < formatted.length; i++) {
      const ch = formatted[i];
      if (ch === '-' || ch === ',' || (ch >= '0' && ch <= '9')) {
        seenTokens += 1;
        if (seenTokens >= meaningfulBefore) {
          nextCursor = i + 1;
          break;
        }
      }
    }
  }

  return { formatted, cursor: nextCursor };
}

/**
 * Normalizes a monetary string to exact 2 decimals with '.' thousands and ',' decimal.
 * Returns '' for empty or lone '-' inputs.
 */
export function formatMonetaryBlur(raw: string): string {
  const num = parseMonetaryText(raw);
  if (num === null) return '';
  return numberToMonetaryDisplay(num);
}

/**
 * Formats a numeric amount into European/Bolivian monetary display:
 * 10921.97 -> "10.921,97"
 * 150000   -> "150.000,00"
 * -2500.5  -> "-2.500,50"
 */
export function numberToMonetaryDisplay(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  const safe = Math.abs(rounded) < 0.0005 ? 0 : rounded;
  const negative = safe < 0;
  const absFixed = Math.abs(safe).toFixed(2);
  const [intPart, decPart] = absFixed.split('.');
  return `${negative ? '-' : ''}${addThousandsDots(intPart)},${decPart}`;
}

/**
 * Parses a European/Bolivian (or standard) monetary string into a finite number, or null.
 * Examples: "10.921,97" -> 10921.97, "150.000,00" -> 150000, "-2.500,50" -> -2500.5
 */
export function parseMonetaryText(raw: string): number | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed === '-' || trimmed === ',' || trimmed === '.') return null;
  const { negative, intDigits, hasDecimal, decDigits } = normalizeRawInput(trimmed);
  if (!intDigits && !decDigits) return null;
  const canonical = `${negative ? '-' : ''}${intDigits || '0'}${hasDecimal ? `.${decDigits || '0'}` : ''}`;
  const num = Number(canonical);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num * 100) / 100;
  return Math.abs(rounded) < 0.0005 ? 0 : rounded;
}
