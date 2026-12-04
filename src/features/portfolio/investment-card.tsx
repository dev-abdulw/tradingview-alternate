"use client";

import { useSettings } from "@/features/settings/settings-store";
import type { Investment } from "@/lib/portfolio/pnl";
import { cn } from "@/lib/utils/cn";
import { InfoTip } from "@/ui/info-tip";
import { signedPct, signedUsd, tone, usd } from "./format";

const fiatFmt = (amount: number, currency: string, locale: string) => {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(
      amount,
    );
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString(locale)}`;
  }
};

function Stat({ label, value, sub, cls }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-fg-subtle">{label}</dt>
      <dd className={cn("num mt-0.5 truncate text-[18px] leading-6 font-semibold", cls ?? "text-fg")}>
        {value}
      </dd>
      {sub && <dd className="num truncate text-meta text-fg-muted">{sub}</dd>}
    </div>
  );
}

/** Money you put into Binance vs what your account is worth now. */
export function InvestmentCard({ inv }: { inv: Investment & { account: number; result: number } }) {
  const locale = useSettings((s) => s.numberFormat);
  const fiats = Object.entries(inv.fiat);
  const resultPct = inv.net > 0 ? inv.result / inv.net : null;
  const sources = [
    inv.counts.p2pBuys && `${inv.counts.p2pBuys} P2P buy${inv.counts.p2pBuys === 1 ? "" : "s"}`,
    inv.counts.deposits && `${inv.counts.deposits} deposit${inv.counts.deposits === 1 ? "" : "s"}`,
  ].filter(Boolean);
  const outs = [
    inv.counts.p2pSells && `${inv.counts.p2pSells} P2P sell${inv.counts.p2pSells === 1 ? "" : "s"}`,
    inv.counts.withdrawals &&
      `${inv.counts.withdrawals} withdrawal${inv.counts.withdrawals === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <section aria-labelledby="investment-title" className="rounded-[10px] border border-line bg-panel p-4">
      <h2 id="investment-title" className="mb-3 flex items-center gap-1.5 text-ui font-semibold text-fg">
        Your investment
        <InfoTip
          title="Your investment"
          label="What is your investment?"
          about="Money you put into Binance (P2P buys and deposits) minus what you took out (P2P sells and withdrawals), valued in USD when it happened. Local-currency totals come straight from your P2P orders."
          read="Overall result = what your account is worth now (Spot and Funding wallets, at live prices) minus your net investment. It includes everything: trades, fees, rewards and coins you still hold."
        />
      </h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
        <Stat
          label="Put in"
          value={usd(inv.inUsd, locale)}
          sub={[
            ...fiats.filter(([, f]) => f.in > 0).map(([c, f]) => fiatFmt(f.in, c, locale)),
            sources.join(" + "),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Stat
          label="Taken out"
          value={usd(inv.outUsd, locale)}
          sub={[
            ...fiats.filter(([, f]) => f.out > 0).map(([c, f]) => fiatFmt(f.out, c, locale)),
            outs.join(" + "),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Stat
          label="Net invested"
          value={usd(inv.net, locale)}
          sub={fiats.map(([c, f]) => fiatFmt(f.in - f.out, c, locale)).join(" · ")}
        />
        <Stat
          label="Account now"
          value={usd(inv.account, locale)}
          sub={`${signedUsd(inv.result, locale)}${resultPct !== null ? ` (${signedPct(resultPct, locale)})` : ""} overall`}
          cls="text-fg"
        />
      </dl>
      <p className={cn("mt-3 text-cell", tone(inv.result))}>
        {inv.result >= 0
          ? `You're up ${usd(inv.result, locale)} on the money you put in.`
          : `You're down ${usd(-inv.result, locale)} on the money you put in.`}
      </p>
    </section>
  );
}
