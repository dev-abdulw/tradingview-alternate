"use client";

import { AlertTriangle, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useSettings } from "@/features/settings/settings-store";
import { SymbolIcon } from "@/features/watchlist/symbol-icon";
import type { Holding, JournalRow } from "@/lib/portfolio/pnl";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Select } from "@/ui/select";
import { Tooltip } from "@/ui/tooltip";
import { compactQty, dateTime, qty, signedPct, signedUsd, tone, usd, usdPrice } from "./format";
import type { PortfolioView } from "./use-portfolio-view";

const th = "meta-label px-2 py-2 text-left font-medium whitespace-nowrap sm:px-3";
const td = "px-2 py-2 whitespace-nowrap sm:px-3";
const num = "num text-right";

function Incomplete({ asset }: { asset: string }) {
  return (
    <Tooltip
      content={`Part of ${asset}'s history is missing (trades before the synced range, or a pair not scanned). Its P&L covers only what's known. Try “Deep scan” or a longer history.`}
    >
      <span
        tabIndex={0}
        aria-label="Incomplete history"
        className="ml-1 inline-flex text-warning [&_svg]:size-3.5"
      >
        <AlertTriangle />
      </span>
    </Tooltip>
  );
}

function Coin({ asset, incomplete }: { asset: string; incomplete?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <SymbolIcon name={asset} assetClass="crypto" />
      <span className="font-medium text-fg">{asset}</span>
      {incomplete && <Incomplete asset={asset} />}
    </span>
  );
}

export function HoldingsTable({ holdings }: { holdings: Holding[] }) {
  const locale = useSettings((s) => s.numberFormat);
  if (!holdings.length) return <p className="p-4 text-cell text-fg-muted">No balances.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-cell">
        <caption className="sr-only">Current holdings with average cost and unrealized profit</caption>
        <thead className="border-b border-line">
          <tr>
            <th className={th}>Coin</th>
            <th className={cn(th, "hidden text-right sm:table-cell")}>Amount</th>
            <th className={cn(th, "hidden text-right sm:table-cell")}>Avg cost</th>
            <th className={cn(th, "hidden text-right sm:table-cell")}>Price</th>
            <th className={cn(th, "text-right")}>Value</th>
            <th className={cn(th, "text-right")}>
              <span className="sm:hidden">P&L</span>
              <span className="hidden sm:inline">Unrealized</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {holdings.map((h) => (
            <tr key={h.asset} className="hover:bg-hover">
              <td className={td}>
                <Coin asset={h.asset} incomplete={h.incomplete} />
                <span className="num mt-0.5 block pl-8 text-meta text-fg-subtle sm:hidden">
                  {compactQty(h.qty, locale)}
                </span>
              </td>
              <td className={cn(td, num, "hidden sm:table-cell")}>{qty(h.qty, locale)}</td>
              <td className={cn(td, num, "hidden text-fg-muted sm:table-cell")}>
                {usdPrice(h.avgCost, locale)}
              </td>
              <td className={cn(td, num, "hidden sm:table-cell")}>{usdPrice(h.price, locale)}</td>
              <td className={cn(td, num, "font-medium")}>{usd(h.value, locale)}</td>
              <td className={cn(td, num, tone(h.unrealized))}>
                {signedUsd(h.unrealized, locale)}
                {h.unrealizedPct !== null && (
                  <span className="block text-meta sm:ml-1.5 sm:inline">
                    {signedPct(h.unrealizedPct, locale)}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CoinsTable({ coins }: { coins: PortfolioView["coins"] }) {
  const locale = useSettings((s) => s.numberFormat);
  if (!coins.length) return <p className="p-4 text-cell text-fg-muted">No coin activity yet.</p>;
  const max = Math.max(1, ...coins.map((c) => Math.abs(c.total)));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-cell">
        <caption className="sr-only">Profit and loss per coin</caption>
        <thead className="border-b border-line">
          <tr>
            <th className={th}>Coin</th>
            <th className={cn(th, "text-right")}>Total P&L</th>
            <th className={cn(th, "hidden w-40 md:table-cell")}>
              <span className="sr-only">Bar</span>
            </th>
            <th className={cn(th, "text-right")}>Realized</th>
            <th className={cn(th, "hidden text-right sm:table-cell")}>Unrealized</th>
            <th className={cn(th, "hidden text-right sm:table-cell")}>Fees</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {coins.map((c) => (
            <tr key={c.asset} className="hover:bg-hover">
              <td className={td}>
                <Coin asset={c.asset} incomplete={c.incomplete} />
              </td>
              <td className={cn(td, num, "font-medium", tone(c.total))}>{signedUsd(c.total, locale)}</td>
              <td className={cn(td, "hidden md:table-cell")} aria-hidden="true">
                <div className="relative h-2">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
                  <span
                    className={cn(
                      "absolute inset-y-0 rounded-[2px]",
                      c.total >= 0 ? "left-1/2 bg-up" : "right-1/2 bg-down",
                    )}
                    style={{ width: `${(Math.abs(c.total) / max) * 50}%` }}
                  />
                </div>
              </td>
              <td className={cn(td, num, tone(c.realized))}>{signedUsd(c.realized, locale)}</td>
              <td className={cn(td, num, "hidden sm:table-cell", tone(c.unrealized))}>
                {signedUsd(c.unrealized, locale)}
              </td>
              <td className={cn(td, num, "hidden text-fg-muted sm:table-cell")}>{usd(c.fees, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const KIND_LABEL: Record<JournalRow["kind"], string> = {
  buy: "Buy",
  sell: "Sell",
  convert: "Convert",
  deposit: "Deposit",
  reward: "Reward",
  "p2p-buy": "P2P buy",
  "p2p-sell": "P2P sell",
  withdrawal: "Withdraw",
};
const PAGE = 50;

export function Journal({ rows }: { rows: JournalRow[] }) {
  const locale = useSettings((s) => s.numberFormat);
  const [kind, setKind] = useState<"all" | JournalRow["kind"]>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rows.filter(
      (r) => (kind === "all" || r.kind === kind) && (!q || r.label.toUpperCase().includes(q)),
    );
  }, [rows, kind, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const view = filtered.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Input
          aria-label="Filter by coin or pair"
          placeholder="Filter: BTC, ETH/USDT…"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setPage(0);
          }}
          className="h-8 w-44"
        />
        <Select<"all" | JournalRow["kind"]>
          aria-label="Type"
          className="h-8 w-32"
          value={kind}
          onValueChange={(v) => {
            setKind(v);
            setPage(0);
          }}
          options={[
            { value: "all", label: "All types" },
            ...(Object.keys(KIND_LABEL) as JournalRow["kind"][]).map((k) => ({
              value: k,
              label: KIND_LABEL[k],
            })),
          ]}
        />
        <span className="text-meta text-fg-subtle">{filtered.length} entries</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => downloadCsv(filtered)}>
          <Download /> CSV
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-cell">
          <caption className="sr-only">Trade journal</caption>
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Type</th>
              <th className={th}>Pair</th>
              <th className={cn(th, "text-right")}>Amount</th>
              <th className={cn(th, "hidden text-right sm:table-cell")}>Price</th>
              <th className={cn(th, "hidden text-right sm:table-cell")}>Value</th>
              <th className={cn(th, "hidden text-right sm:table-cell")}>Fee</th>
              <th className={cn(th, "text-right")}>P&L</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {view.map((r) => (
              <tr key={r.key} className="hover:bg-hover">
                <td className={cn(td, "text-fg-muted")}>{dateTime(r.time, locale)}</td>
                <td className={td}>
                  <span
                    className={cn(
                      "rounded-[4px] px-1.5 py-0.5 text-meta font-medium",
                      r.kind === "buy"
                        ? "bg-up-muted text-up"
                        : r.kind === "sell"
                          ? "bg-down-muted text-down"
                          : "bg-hover text-fg-muted",
                    )}
                  >
                    {KIND_LABEL[r.kind]}
                  </span>
                </td>
                <td className={cn(td, "font-medium text-fg")}>{r.label}</td>
                <td className={cn(td, num)}>{qty(r.qty, locale)}</td>
                <td className={cn(td, num, "hidden text-fg-muted sm:table-cell")}>
                  {r.price === null ? "—" : qty(r.price, locale)}
                </td>
                <td className={cn(td, num, "hidden sm:table-cell")}>{usd(r.usd, locale)}</td>
                <td className={cn(td, num, "hidden text-fg-muted sm:table-cell")}>
                  {r.feeUsd ? usd(r.feeUsd, locale) : "—"}
                </td>
                <td className={cn(td, num, "font-medium", tone(r.pnl))}>
                  {r.pnl === null ? "—" : signedUsd(r.pnl, locale)}
                  {r.partial && <Incomplete asset={r.asset} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 px-3 py-2 text-cell">
          <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="num text-fg-muted">
            {page + 1} / {pages}
          </span>
          <Button size="sm" variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function downloadCsv(rows: JournalRow[]) {
  const esc = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "date_utc",
    "type",
    "pair",
    "amount",
    "price",
    "value_usd",
    "fee_usd",
    "pnl_usd",
    "incomplete",
  ];
  const lines = rows.map((r) =>
    [
      new Date(r.time).toISOString(),
      r.kind,
      r.label,
      r.qty,
      r.price,
      r.usd,
      r.feeUsd,
      r.pnl,
      r.partial ? "yes" : "",
    ]
      .map(esc)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `binance-journal-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
