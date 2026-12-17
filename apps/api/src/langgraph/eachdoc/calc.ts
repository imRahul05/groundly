/** Numbers that may be used in a calculation without being in the document. */
const FREE_NUMBERS = new Set([1, 2, 3, 4, 7, 12, 24, 30, 52, 100, 365, 1000, 100000, 10000000]);

const UNIT_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALE_WORDS: Record<string, number> = {
  hundred: 100, thousand: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, lacs: 100_000,
  crore: 10_000_000, crores: 10_000_000, million: 1_000_000, billion: 1_000_000_000,
};

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-9);
}

/**
 * Every number a text states, as digits ("1,20,000", "2.5 crore") or words
 * ("twelve", "five lakh"), so an expression can be checked against it.
 */
export function numbersIn(text: string): number[] {
  const found: number[] = [];
  const lower = text.toLowerCase();
  // Digits, then an optional scale word: "2.5 crore" is 25,000,000 as well.
  for (const m of lower.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(hundred|thousand|lakhs?|lacs?|crores?|million|billion)?/g)) {
    const value = Number((m[1] ?? '').replace(/,/g, ''));
    if (!Number.isFinite(value)) {
      continue;
    }
    found.push(value);
    const scale = m[2] ? SCALE_WORDS[m[2]] : undefined;
    if (scale !== undefined) {
      found.push(value * scale);
    }
  }
  // Number words: "twenty five", "five lakh", "one hundred and twenty".
  const words = lower.split(/[^a-z]+/).filter(Boolean);
  let total = 0;
  let current = 0;
  let open = false;
  const flush = (): void => {
    if (open) {
      found.push(total + current);
    }
    total = 0;
    current = 0;
    open = false;
  };
  for (const word of words) {
    const unit = UNIT_WORDS[word];
    const scale = SCALE_WORDS[word];
    if (unit !== undefined) {
      current += unit;
      open = true;
    } else if (scale !== undefined && open) {
      if (scale === 100) {
        current *= 100;
      } else {
        total += current * scale;
        current = 0;
      }
    } else if (word !== 'and' || !open) {
      flush();
    }
  }
  flush();
  return found;
}

export interface Calculation {
  value: number;
  numbers: number[];
}

/**
 * Evaluates numbers, + - * / and brackets. No eval: a small parser that
 * returns null for anything else.
 */
export function evaluate(expression: string): Calculation | null {
  const source = expression.replace(/(\d),(?=\d{2,3}\b)/g, '$1');
  const tokens = source.match(/\d+(?:\.\d+)?|[()+\-*/]|\S/g) ?? [];
  const numbers: number[] = [];
  let pos = 0;

  const factor = (): number | null => {
    const token = tokens[pos];
    if (token === undefined) {
      return null;
    }
    pos += 1;
    if (token === '-') {
      const inner = factor();
      return inner === null ? null : -inner;
    }
    if (token === '(') {
      const inner = sum();
      if (inner === null || tokens[pos] !== ')') {
        return null;
      }
      pos += 1;
      return inner;
    }
    if (/^\d/.test(token)) {
      const value = Number(token);
      numbers.push(value);
      return value;
    }
    return null;
  };
  const product = (): number | null => {
    let left = factor();
    while (left !== null && (tokens[pos] === '*' || tokens[pos] === '/')) {
      const op = tokens[pos];
      pos += 1;
      const right = factor();
      if (right === null || (op === '/' && right === 0)) {
        return null;
      }
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  function sum(): number | null {
    let left = product();
    while (left !== null && (tokens[pos] === '+' || tokens[pos] === '-')) {
      const op = tokens[pos];
      pos += 1;
      const right = product();
      if (right === null) {
        return null;
      }
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  const value = sum();
  if (value === null || pos !== tokens.length || !Number.isFinite(value) || numbers.length === 0) {
    return null;
  }
  return { value: Math.round(value * 100) / 100, numbers };
}

export type CalcOutcome =
  | { ok: true; value: number }
  | { ok: false; reason: string };

/** The expression's value, only if every number in it comes from the document. */
export function calculateFromDocument(expression: string, documentText: string): CalcOutcome {
  const parsed = evaluate(expression);
  if (!parsed) {
    return { ok: false, reason: 'the calculation could not be evaluated' };
  }
  const known = numbersIn(documentText);
  const stray = parsed.numbers.find(
    (n) => !FREE_NUMBERS.has(n) && !known.some((k) => near(k, n))
  );
  if (stray !== undefined) {
    return { ok: false, reason: `the number ${stray} is not in the document` };
  }
  return { ok: true, value: parsed.value };
}
