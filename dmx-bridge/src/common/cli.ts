export class FlagReader {
  constructor(private readonly argv: readonly string[], private readonly offset = 2) {}

  has(name: string) {
    return this.argv.includes(name);
  }

  string(name: string, fallback: string): string;
  string(name: string, fallback?: undefined): string | undefined;
  string(name: string, fallback?: string) {
    const value = this.lookup(name);
    if (value === undefined) {
      return fallback;
    }
    return value;
  }

  requiredString(name: string) {
    const value = this.lookup(name);
    if (value === undefined) {
      throw new Error(`Missing value for ${name}`);
    }
    return value;
  }

  number(name: string, fallback: number) {
    const value = this.lookup(name);
    if (value === undefined) {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Expected numeric value for ${name}`);
    }
    return parsed;
  }

  enum<T extends string>(name: string, options: readonly T[], fallback: T): T {
    const value = this.lookup(name);
    if (value === undefined) {
      return fallback;
    }
    if (!(options as readonly string[]).includes(value)) {
      throw new Error(`${name} must be one of: ${options.join(', ')}`);
    }
    return value as T;
  }

  positionalAt(index: number, fallback?: string) {
    return this.argv[this.offset + index] ?? fallback;
  }

  positionalNumberAt(index: number, fallback: number) {
    const raw = this.argv[this.offset + index];
    if (raw === undefined) {
      return fallback;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Positional argument ${index} must be numeric, got "${raw}"`);
    }
    return parsed;
  }

  private lookup(name: string) {
    const inline = this.argv.find((arg) => arg.startsWith(`${name}=`));
    if (inline) {
      return inline.slice(name.length + 1);
    }
    const index = this.argv.indexOf(name);
    if (index === -1) {
      return undefined;
    }
    const value = this.argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${name}`);
    }
    return value;
  }
}

export function parsePositiveIntegerList(value: string | undefined): number[] {
  if (!value) {
    return [];
  }
  const values: number[] = [];
  for (const segment of value.split(',')) {
    const parsed = Number(segment.trim());
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error(`Expected comma-separated positive integers, got "${value}"`);
    }
    values.push(parsed);
  }
  return values;
}

export function parseByteList(value: string | undefined): number[] {
  if (!value) {
    return [];
  }
  const values: number[] = [];
  for (const segment of value.split(',')) {
    const parsed = Number(segment.trim());
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 255) {
      throw new Error(`Expected comma-separated 0-255 integers, got "${value}"`);
    }
    values.push(parsed);
  }
  return values;
}

export function parseStepNumberSet(value: string | undefined): Set<number> {
  return new Set(parsePositiveIntegerList(value));
}

export function parseStepNumberMap<V>(
  value: string | undefined,
  parseValue: (segment: string) => V,
  description: string,
): Map<number, V> {
  const map = new Map<number, V>();
  if (!value) {
    return map;
  }
  for (const segment of value.split(',')) {
    const [stepSegment, valueSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(description);
    }
    map.set(step, parseValue(valueSegment?.trim() ?? ''));
  }
  return map;
}
