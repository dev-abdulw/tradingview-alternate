/** Money and quantity formatting for the dashboard (true minus signs, user's number format). */
const cache = new Map<string, Intl.NumberFormat>();
const nf = (locale: string, o: Intl.NumberFormatOptions) => {
  const k = `${locale}|${JSON.stringify(o)}`;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.NumberFormat(locale, o)));
  return f;
};

const minus = (s: string) => s.replace("-", "−");

/** Money amounts: $1,234.56 · −$12.30 · $0.42 · <$0.01 (dust isn't shown as $0.00000001). */
export function usd(v: number | null | undefined, locale = "en-US"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  // Under a cent: "<$0.01" either way (the color still says gain or loss).
  if (abs > 0 && abs < 0.01) return `<${nf(locale, { style: "currency", currency: "USD" }).format(0.01)}`;
  return minus(
    nf(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(v),
  );
}

/** Prices keep their significant digits: $51,161.61 · $0.00000322. */
export function usdPrice(v: number | null | undefined, locale = "en-US"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const digits =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 4 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return minus(nf(locale, { style: "currency", currency: "USD", ...digits }).format(v));
}

/** +$12.30 / −$12.30 */
export const signedUsd = (v: number | null | undefined, locale = "en-US") =>
  v === null || v === undefined ? "—" : v >= 0.01 ? `+${usd(v, locale)}` : usd(v, locale);

/** Compact for tiles: $12.3K */
export function usdCompact(v: number | null | undefined, locale = "en-US"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (Math.abs(v) < 10_000) return usd(v, locale);
  return minus(
    nf(locale, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(
      v,
    ),
  );
}

export const signedPct = (v: number | null | undefined, locale = "en-US") => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = nf(locale, { style: "percent", maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(
    Math.abs(v),
  );
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
};

/** Coin amounts: up to 8 decimals, trimmed. */
export const qty = (v: number, locale = "en-US") =>
  nf(locale, { maximumFractionDigits: v >= 1000 ? 2 : v >= 1 ? 4 : 8 }).format(v);

export const tone = (v: number | null | undefined) =>
  v === null || v === undefined || v === 0 ? "text-fg-muted" : v > 0 ? "text-up" : "text-down";

export const dateTime = (t: number, locale = "en-US") =>
  new Date(t).toLocaleString(locale, {
    year: "2-digit",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
};

/** 44.5M · 1.8 · 0.0169: short amounts for narrow screens. */
export const compactQty = (v: number, locale = "en-US") =>
  v >= 10_000 ? nf(locale, { notation: "compact", maximumFractionDigits: 1 }).format(v) : qty(v, locale);
