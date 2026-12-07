import { expect, test, type Page } from "@playwright/test";
import { chartCanvas, openApp } from "./helpers";

async function selectSymbol(page: Page, symbol: string): Promise<number> {
  const t0 = Date.now();
  await page.locator(`[role="row"][data-symbol="binance:spot:${symbol}"]`).click();
  await expect(chartCanvas(page)).toHaveAttribute("data-series", new RegExp(`^binance:spot:${symbol}\\|`));
  return Date.now() - t0;
}

test("switching symbol and timeframe is under 300ms from cache", async ({ page }) => {
  await openApp(page);
  await selectSymbol(page, "ETHUSDT"); // warm the cache
  expect(await selectSymbol(page, "BTCUSDT")).toBeLessThan(300);
  expect(await selectSymbol(page, "ETHUSDT")).toBeLessThan(300);

  const tf = async (label: string, code: string) => {
    const t0 = Date.now();
    await page.getByRole("radio", { name: label, exact: true }).first().click();
    await expect(chartCanvas(page)).toHaveAttribute("data-series", new RegExp(`\\|${code}$`));
    return Date.now() - t0;
  };
  await tf("4 hours", "4h");
  expect(await tf("1 hour", "1h")).toBeLessThan(300);
  expect(await tf("4 hours", "4h")).toBeLessThan(300);
});

test("recommended set is opt-in: one click adds it with plain-English readings, another removes it", async ({
  page,
}) => {
  await openApp(page);
  const legends = page.locator(".group\\/ind");
  await expect(legends).toHaveCount(0); // the chart starts clean
  const recommended = () => page.getByRole("menuitemcheckbox", { name: /Use recommended set/ });
  await page.getByRole("button", { name: "Indicators" }).click();
  await expect(recommended()).toHaveAttribute("aria-checked", "false");
  await recommended().click();
  // EMA 21 + Supertrend on the price, RSI + MACD below.
  await expect(legends).toHaveCount(4);
  await expect(legends.nth(0)).toContainText(/EMA 21 close [\d,]+\.\d+/);
  await expect(legends.nth(0)).toContainText(/Price (above|below)|Just crossed/);
  await expect(legends.nth(1)).toContainText(/Uptrend|Downtrend|Just turned/);
  await expect(legends.nth(2)).toContainText(/momentum|Overbought|Oversold/);
  await expect(legends.nth(3)).toContainText(/Bullish|Bearish/);
  // ⓘ explains what the indicator does.
  await page.getByRole("button", { name: "What is RSI?" }).click();
  await expect(page.getByRole("dialog")).toContainText("How to read it");
  await page.keyboard.press("Escape");
  // Clicking it again removes the set.
  await page.getByRole("button", { name: "Indicators" }).click();
  await expect(recommended()).toHaveAttribute("aria-checked", "true");
  await recommended().click();
  await expect(legends).toHaveCount(0);
});

test("indicators toggle on and off, persist, and mix with the recommended set", async ({ page }) => {
  await openApp(page);
  for (const name of [/ADX/, /Money flow index/]) {
    await page.getByRole("button", { name: "Indicators" }).click();
    await page.getByRole("menuitemcheckbox", { name }).click();
  }
  const legends = page.locator(".group\\/ind");
  await expect(legends).toHaveCount(2);
  // Clicking a checked indicator again removes it (no duplicates).
  await page.getByRole("button", { name: "Indicators" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /Money flow index/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("menuitemcheckbox", { name: /Money flow index/ }).click();
  await expect(legends).toHaveCount(1);
  await page.getByRole("button", { name: "Indicators" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Money flow index/ }).click();
  await expect(legends).toHaveCount(2);
  await expect(legends.filter({ hasText: "ADX" })).toContainText(/trend|choppy/i);
  await page.reload();
  await expect(page.locator(".group\\/ind")).toHaveCount(2);
  await page.getByRole("button", { name: "Indicators" }).click();
  // The recommended set adds on top and is removed on its own, leaving these two.
  await page.getByRole("menuitemcheckbox", { name: /Use recommended set/ }).click();
  await expect(page.locator(".group\\/ind")).toHaveCount(6);
  await page.getByRole("button", { name: "Indicators" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Use recommended set/ }).click();
  await expect(page.locator(".group\\/ind")).toHaveCount(2);
});

test("drawings are saved per symbol and survive a reload", async ({ page }) => {
  await openApp(page);
  const box = (await chartCanvas(page).boundingBox())!;
  await page.locator("body").press("t");
  await page.mouse.click(box.x + box.width * 0.35, box.y + 180);
  await page.mouse.click(box.x + box.width * 0.6, box.y + 120);
  await page.locator("body").press("h");
  await page.mouse.click(box.x + box.width * 0.5, box.y + 240);
  const saved = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("markets:drawings") ?? "{}").rows?.map(
        (r: { data: { type: string } }) => r.data.type,
      ),
    );
  await expect.poll(saved).toEqual(["trend", "hline"]);
  await page.reload();
  await expect(chartCanvas(page)).toHaveAttribute("data-series", /BTCUSDT/);
  await expect.poll(saved).toEqual(["trend", "hline"]);
});

test("drawing like TradingView: press-drag to draw, positions, and the options bar", async ({ page }) => {
  await openApp(page);
  const box = (await chartCanvas(page).boundingBox())!;
  const types = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("markets:drawings") ?? "{}").rows?.map(
        (r: { data: { type: string; points: unknown[] } }) => `${r.data.type}:${r.data.points.length}`,
      ),
    );
  // Press and drag draws a trend line in one gesture (and shows a hint while the tool is on).
  await page.locator("body").press("t");
  await expect(page.getByRole("status").filter({ hasText: "Trend line" })).toBeVisible();
  await page.mouse.move(box.x + box.width * 0.3, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 140, { steps: 10 });
  await page.mouse.up();
  await expect.poll(types).toEqual(["trend:2"]);
  // The new drawing is selected, with TradingView-style options.
  const bar = page.getByRole("toolbar", { name: "Trend line options" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Copy" }).click();
  await expect.poll(types).toEqual(["trend:2", "trend:2"]);
  await page
    .getByRole("toolbar", { name: "Trend line options" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect.poll(types).toEqual(["trend:2"]);
  // A long position is one click: entry, target and stop.
  await page.locator("body").press("l");
  await page.mouse.click(box.x + box.width * 0.45, box.y + 260);
  await expect.poll(types).toEqual(["trend:2", "long:3"]);
  await expect(page.getByRole("toolbar", { name: "Long position options" })).toBeVisible();
});

test("alert from the chart's context menu triggers a toast", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  await openApp(page);
  const box = (await chartCanvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 150, { button: "right" });
  await page.getByRole("menuitem", { name: /Add alert at/ }).click();
  const dialog = page.getByRole("dialog", { name: "Create alert" });
  const now = Number((await dialog.getByText(/^Now /).innerText()).replace(/[^\d.]/g, ""));
  await dialog.getByRole("radio", { name: "Below" }).click();
  await dialog.locator("#alert-price").fill(String(Math.round(now * 1.01))); // already below → fires on next tick
  await dialog.getByRole("button", { name: "Create alert" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "falls to" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: /^Alerts/ })).toHaveAccessibleName("Alerts");
});

test("multi-chart 2×2 loads four charts", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Chart layout" }).click();
  await page.getByRole("menuitemradio", { name: /2×2/ }).click();
  await expect(page.locator('[data-testid="chart-canvas"][data-series]')).toHaveCount(4, { timeout: 30_000 });
});

test("opening the portfolio from the charts tears charts down cleanly (no “Object is disposed”)", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openApp(page);
  await page.waitForTimeout(1000);
  await page.getByRole("link", { name: "Portfolio" }).first().click();
  await page.waitForURL("**/portfolio");
  await page.waitForTimeout(1000);
  expect(errors).toEqual([]);
});

test("order flow: CVD indicator, Flow tab with big trades, walls and liquidations", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openApp(page);
  await page.getByRole("button", { name: "Indicators" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Cumulative volume delta/ }).click();
  await expect(page.locator(".group\\/ind").filter({ hasText: "CVD" })).toContainText(
    /driving|weak buying|being bought|absorbing/,
  );
  await page.getByRole("tab", { name: "Flow" }).click();
  const flow = page.getByLabel("Order flow");
  await expect(flow.getByRole("region", { name: "Big trades" })).toBeVisible();
  await expect(flow.getByRole("region", { name: "Order book walls" })).toContainText(
    /Within 1% of the price/,
    {
      timeout: 20_000,
    },
  );
  await expect(flow.getByRole("region", { name: "Liquidations" })).toBeVisible();
  await expect(flow.getByRole("switch")).toHaveCount(3);
  expect(errors).toEqual([]);
});
