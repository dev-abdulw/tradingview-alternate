import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function seriousA11yIssues(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join(", ")}`,
    );
}

test("portfolio is locked, unlocks with the password, syncs and shows P&L", async ({ page, request }) => {
  // The first sync prices history from Binance's public API, which can be slow at times.
  test.setTimeout(180_000);
  // Data endpoints refuse requests without the session cookie.
  expect((await request.get("/api/portfolio/balances")).status()).toBe(401);

  await page.goto("/portfolio");
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(await seriousA11yIssues(page)).toEqual([]);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Wrong password" })).toBeVisible();

  await page.getByLabel("Password").fill("e2e-portfolio-pass");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Realized P&L over time")).toBeVisible({ timeout: 150_000 });
  await expect(page.getByRole("button", { name: "Sync" })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("Win rate")).toBeVisible();
  await expect(page.getByText(/closed trades/)).toBeVisible();
  expect(await seriousA11yIssues(page)).toEqual([]);

  // The page scrolls (the app shell locks body scrolling; the portfolio has its own scroller).
  const scroller = page.locator("main").locator("..");
  await page.mouse.move(600, 500);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

  // Holdings, per-coin and journal views.
  await expect(page.getByRole("table", { name: /Current holdings/ })).toContainText("BTC");
  await page.getByRole("tab", { name: "By coin" }).click();
  await expect(page.getByRole("table", { name: "Profit and loss per coin" })).toContainText("DOGE"); // bought and fully sold
  await page.getByRole("tab", { name: "Journal" }).click();
  const journal = page.getByRole("table", { name: "Trade journal" });
  await expect(journal.locator("tbody tr")).not.toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/binance-journal-.*\.csv/);

  // Signing out locks it again.
  await page.getByRole("button", { name: "Portfolio options" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
});
