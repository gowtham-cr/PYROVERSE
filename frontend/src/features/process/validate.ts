/**
 * Input validation for operating conditions. Only physical admissibility is
 * checked here (numbers, positivity, ordering). Model validity ranges come
 * from each approved Model Specification and are added with the model.
 */
export interface Rule {
  label: string;
  required?: boolean;
  /** Exclusive lower bound. */
  gt?: number;
  /** Inclusive lower bound. */
  ge?: number;
  /** Inclusive upper bound. */
  le?: number;
  unit?: string;
}

export function validateNumber(raw: string, rule: Rule): string | null {
  const t = raw.trim();
  if (t === "") return rule.required ? `${rule.label} is required` : null;
  const v = Number(t);
  if (!Number.isFinite(v)) return "Enter a number";
  const u = rule.unit ? ` ${rule.unit}` : "";
  if (rule.gt !== undefined && !(v > rule.gt)) return `Must be greater than ${rule.gt}${u}`;
  if (rule.ge !== undefined && v < rule.ge) return `Must be at least ${rule.ge}${u}`;
  if (rule.le !== undefined && v > rule.le) return `Must not exceed ${rule.le}${u}`;
  return null;
}

export function validateAll<K extends string>(values: Record<K, string>, rules: Partial<Record<K, Rule>>) {
  const errors: Partial<Record<K, string>> = {};
  for (const k of Object.keys(rules) as K[]) {
    const e = validateNumber(values[k], rules[k]!);
    if (e) errors[k] = e;
  }
  return errors;
}

/** °C to K, exact by definition of the Celsius scale. */
export const toKelvin = (c: number) => c + 273.15;
