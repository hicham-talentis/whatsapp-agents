/** PIOLET's catalog and the arithmetic of a quote. Pure functions: no model ever computes a price. */

export interface Product {
  ref: string;
  name: string;
  /** Surface covered by one board, in m². */
  areaM2: number;
  /** Price of one board, in euro cents. */
  unitPriceCents: number;
  stock: number;
}

/** Initial catalog of the exercise. */
export const INITIAL_CATALOG: Product[] = [
  { ref: 'STD', name: 'Plaque standard', areaM2: 3, unitPriceCents: 920, stock: 40 },
  { ref: 'HYD', name: 'Plaque hydrofuge grand format', areaM2: 3, unitPriceCents: 1480, stock: 12 },
  { ref: 'MINI', name: 'Plaque hydrofuge compacte', areaM2: 1.5, unitPriceCents: 890, stock: 20 },
];

export type Unit = 'piece' | 'm2';

export interface RequestedItem {
  ref: string;
  quantity: number;
  unit: Unit;
}

export interface QuoteLine {
  ref: string;
  name: string;
  pieces: number;
  unitPriceCents: number;
  totalCents: number;
  /** When the customer asked for a surface: what they asked and what the boards cover. */
  requestedM2: number | null;
  coveredM2: number | null;
}

export type LineError =
  | { kind: 'unknown_product'; ref: string }
  | { kind: 'invalid_quantity'; ref: string }
  | { kind: 'insufficient_stock'; ref: string; name: string; pieces: number; stock: number };

/**
 * Boards needed for a surface: always rounded up (you cannot buy 2.33 boards).
 * A tiny epsilon keeps 6 m² / 3 m² at exactly 2 despite floating point.
 */
export function piecesFor(item: RequestedItem, product: Product): number {
  if (item.unit === 'piece') return item.quantity;
  return Math.ceil(item.quantity / product.areaM2 - 1e-9);
}

export function buildLines(
  items: RequestedItem[],
  catalog: Product[],
): { ok: true; lines: QuoteLine[]; totalCents: number } | { ok: false; errors: LineError[] } {
  const byRef = new Map(catalog.map((p) => [p.ref, p]));
  const merged = new Map<string, QuoteLine>();
  const errors: LineError[] = [];

  for (const item of items) {
    const ref = item.ref.toUpperCase();
    const product = byRef.get(ref);
    if (!product) {
      errors.push({ kind: 'unknown_product', ref });
      continue;
    }
    const validNumber =
      Number.isFinite(item.quantity) && item.quantity > 0 && item.quantity <= 10_000;
    if (!validNumber || (item.unit === 'piece' && !Number.isInteger(item.quantity))) {
      errors.push({ kind: 'invalid_quantity', ref });
      continue;
    }
    const pieces = piecesFor({ ...item, ref }, product);
    const prev = merged.get(ref);
    const total = (prev?.pieces ?? 0) + pieces;
    const requestedM2 =
      item.unit === 'm2' ? (prev?.requestedM2 ?? 0) + item.quantity : (prev?.requestedM2 ?? null);
    merged.set(ref, {
      ref,
      name: product.name,
      pieces: total,
      unitPriceCents: product.unitPriceCents,
      totalCents: total * product.unitPriceCents,
      requestedM2,
      coveredM2: requestedM2 === null ? null : round2(total * product.areaM2),
    });
  }

  for (const line of merged.values()) {
    const product = byRef.get(line.ref)!;
    if (line.pieces > product.stock) {
      errors.push({
        kind: 'insufficient_stock',
        ref: line.ref,
        name: product.name,
        pieces: line.pieces,
        stock: product.stock,
      });
    }
  }
  if (errors.length) return { ok: false, errors };
  const lines = [...merged.values()];
  return { ok: true, lines, totalCents: lines.reduce((s, l) => s + l.totalCents, 0) };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 7400 → "74,00 €" (French format, narrow no-break space handled by Intl). */
export function euros(cents: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
    .format(cents / 100)
    .replace(/[\u202f\u00a0]/g, ' ');
}

export function m2(n: number): string {
  return `${String(n).replace('.', ',')} m²`;
}
