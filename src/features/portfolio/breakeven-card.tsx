"use client";

import { useSettings } from "@/features/settings/settings-store";
import { SymbolIcon } from "@/features/watchlist/symbol-icon";
import type { Breakeven } from "@/lib/portfolio/pnl";
import { InfoTip } from "@/ui/info-tip";
import { signedPct, usd, usdPrice } from "./format";

const th = "meta-label px-2 py-2 text-right font-medium whitespace-nowrap sm:px-3";
const td = "num px-2 py-2 text-right whitespace-nowrap sm:px-3";

function Need({ pct, locale }: { pct: number; locale: string }) {
  return (
    <span className="ml-1.5 rounded-[4px] bg-warning-muted px-1.5 py-0.5 text-meta font-medium text-warning">
      {signedPct(pct, locale)}
    </span>
  );
}

/**
 * Shown when your holdings are worth less than you paid. Two targets:
 *  - Back to cost: each coin's own breakeven (its average buy price, fees included).
 *  - Total investment: also win back what you lost on coins you've already sold,
 *    with every coin you hold rising by the same %.
 */
export function BreakevenCard({ b }: { b: Breakeven }) {
  const locale = useSettings((s) => s.numberFormat);
  const hasRealized = b.moveAll !== null;

  return (
    <section aria-labelledby="breakeven-title" className="rounded-[10px] border border-line bg-panel p-4">
      <h2 id="breakeven-title" className="flex items-center gap-1.5 text-ui font-semibold text-fg">
        Breakeven
        <InfoTip
          title="Breakeven"
          label="What is breakeven?"
          about="The prices your current coins need to reach for you to stop being at a loss."
          read="“Back to cost” = each coin returns to your average buy price (fees included). “Total investment” = your whole account gets back to the money you put in (losses on coins you already sold included), with every coin you hold rising by the same %."
        />
      </h2>

      <dl className="mt-2 grid gap-2 text-cell sm:grid-cols-2">
        <div className="rounded-[8px] bg-hover/50 p-2.5">
          <dt className="text-meta text-fg-subtle">Back to cost</dt>
          <dd className="mt-0.5 text-fg-muted">
            Worth <span className="num font-medium text-fg">{usd(b.value, locale)}</span> vs{" "}
            <span className="num font-medium text-fg">{usd(b.cost, locale)}</span> paid: needs{" "}
            <span className="num font-semibold text-warning">{signedPct(b.move, locale)}</span> together (
            <span className="num">{usd(b.cost - b.value, locale)}</span>)
          </dd>
        </div>
        {hasRealized && (
          <div className="rounded-[8px] bg-hover/50 p-2.5">
            <dt className="text-meta text-fg-subtle">Total investment</dt>
            <dd className="mt-0.5 text-fg-muted">
              {b.basis === "invested" ? (
                <>
                  Get the account back to the{" "}
                  <span className="num font-medium text-fg">{usd(b.target, locale)}</span> you put in:
                  needs{" "}
                </>
              ) : (
                <>
                  Also recover{" "}
                  <span className="num font-medium text-down">{usd(b.realizedLoss, locale)}</span> lost on
                  sales: needs{" "}
                </>
              )}
              <span className="num font-semibold text-warning">{signedPct(b.moveAll, locale)}</span> on every
              coin (<span className="num">{usd(b.moveAll! * b.value, locale)}</span>)
            </dd>
          </div>
        )}
      </dl>

      {b.rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-cell">
            <caption className="sr-only">Breakeven price per coin</caption>
            <thead className="border-b border-line">
              <tr>
                <th className={`${th} text-left`}>Coin</th>
                <th className={`${th} hidden sm:table-cell`}>Now</th>
                <th className={th}>Back to cost</th>
                {hasRealized && <th className={th}>Total investment</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {b.rows.map((r) => (
                <tr key={r.asset}>
                  <td className="px-2 py-2 sm:px-3">
                    <span className="flex items-center gap-2">
                      <SymbolIcon name={r.asset} assetClass="crypto" />
                      <span className="font-medium text-fg">{r.asset}</span>
                    </span>
                  </td>
                  <td className={`${td} hidden text-fg-muted sm:table-cell`}>{usdPrice(r.price, locale)}</td>
                  <td className={td}>
                    {r.move <= 0 ? (
                      <span className="text-up">Above cost ✓</span>
                    ) : (
                      <>
                        <span className="font-medium text-fg">{usdPrice(r.breakeven, locale)}</span>
                        <span className="block sm:inline">
                          <Need pct={r.move} locale={locale} />
                        </span>
                      </>
                    )}
                  </td>
                  {hasRealized && (
                    <td className={td}>
                      <span className="font-medium text-fg">{usdPrice(r.recoverAll, locale)}</span>
                      <span className="block sm:inline">
                        <Need pct={b.moveAll!} locale={locale} />
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-meta text-fg-subtle">
        Breakeven includes fees. Coins worth under $1 and coins with an unknown cost are left out.
      </p>
    </section>
  );
}
