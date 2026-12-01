import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// W12: a talk opened from a file survives the reload keys, a fresh connection, and (when the
// presenter ticks the box) a real reload of the page.

async function openFile(page: Page): Promise<string> {
  await page.goto("./");
  await page.locator("#file").setInputFiles("fixtures/overlays.pdf");
  await expect(page.locator("#phone-status")).toContainText("Other devices join with this code", { timeout: 15_000 });
  const code = (await page.locator("#join-code").textContent()) ?? "";
  expect(code).toMatch(/^[a-z]{3,}-[a-z]{3,}$/);
  return code;
}

/** Another device joins with the code and is sent the slides. */
async function joins(page: Page, code: string): Promise<void> {
  await page.goto("./");
  await page.locator("#code").fill(code);
  await page.locator("#code").press("Enter");
  await expect(page.locator("#deck-summary")).toHaveText("9 frames, 23 pages", { timeout: 20_000 });
}

test("Reconnect and the reload keys replace the connection and keep the slides", async ({ browser }) => {
  const laptop = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const code = await openFile(laptop);
  await laptop.evaluate(() => ((window as unknown as { marker?: number }).marker = 1)); // gone if the page reloads

  await laptop.locator("#reconnect").click();
  await expect(laptop.locator("#phone-status")).toContainText("Other devices join with this code");

  // Ctrl+R and Cmd+R do not reload: the page, its slides and its code stay.
  await laptop.keyboard.press("Control+r");
  await expect(laptop.locator("#status")).toHaveText("Reconnected. The slides were kept.");
  await laptop.keyboard.press("Meta+r");
  await laptop.waitForTimeout(500);
  expect(await laptop.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  await expect(laptop.locator("#join-code")).toHaveText(code);
  await expect(laptop.locator("#phone-status")).toContainText("Other devices join with this code");

  // And the talk can still be joined over the new connection.
  const room = await (await browser.newContext()).newPage();
  await joins(room, code);
  await room.context().close();
  await laptop.context().close();
});

test("with the box ticked, a reload brings the slides back under the same code; unticked, nothing is kept", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const laptop = await context.newPage();
  laptop.on("dialog", (d) => void d.accept()); // the browser's "leave this page?" where it still asks
  const code = await openFile(laptop);

  // Off by default: nothing is stored.
  await expect(laptop.locator("#keep")).not.toBeChecked();
  expect(await laptop.evaluate(() => sessionStorage.length)).toBe(0);

  await laptop.locator("#keep").check();
  await expect.poll(() => laptop.evaluate(() => sessionStorage.getItem("seminar.keep") !== null)).toBe(true);
  // What is stored is not the code, nor a PDF anyone could read.
  const stored = await laptop.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage));
  expect(stored).not.toContain(code);

  await laptop.reload();
  await expect(laptop.locator("#deck-summary")).toHaveText("9 frames, 23 pages", { timeout: 15_000 });
  await expect(laptop.locator("#join-code")).toHaveText(code);
  await expect(laptop.locator("#keep")).toBeChecked();
  await expect(laptop.locator("#phone-status")).toContainText("Other devices join with this code");

  // Another device joins the reloaded talk with the same code.
  const room = await (await browser.newContext()).newPage();
  await joins(room, code);
  await room.context().close();

  // Unticking deletes the copy: the next reload starts afresh.
  await laptop.locator("#keep").uncheck();
  await expect.poll(() => laptop.evaluate(() => sessionStorage.getItem("seminar.keep"))).toBeNull();
  await laptop.reload();
  await expect(laptop.locator("#choose")).toBeVisible();
  await expect(laptop.locator("#ready")).toBeHidden();

  // Ticked again (the box is remembered on this device), then Leave: nothing is left behind.
  await laptop.locator("#file").setInputFiles("fixtures/overlays.pdf");
  await expect(laptop.locator("#phone-status")).toContainText("Other devices join with this code", { timeout: 15_000 });
  await laptop.locator("#keep").check();
  await expect.poll(() => laptop.evaluate(() => sessionStorage.getItem("seminar.keep") !== null)).toBe(true);
  await laptop.locator("#another").click();
  await expect(laptop.locator("#choose")).toBeVisible();
  expect(await laptop.evaluate(() => sessionStorage.getItem("seminar.keep"))).toBeNull();
  await expect.poll(() => laptop.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  await context.close();
});

test("a new talk's code is two words, and a code somebody is using is noticed", async ({ browser }) => {
  const laptop = await (await browser.newContext()).newPage();
  const code = await openFile(laptop);
  expect(code).toMatch(/^[a-z]{3,}-[a-z]{3,}$/);

  // Another device, about to make a code of its own, asks whether that one is free.
  const other = await (await browser.newContext()).newPage();
  await other.goto("./");
  const inUse = (c: string): Promise<boolean> =>
    other.evaluate((x) => (window as unknown as { __seminarCodeInUse(code: string): Promise<boolean> }).__seminarCodeInUse(x), c);
  expect(await inUse(code)).toBe(true);
  expect(await inUse("nobody-has-this")).toBe(false);

  // The check leaves the talk as it was: still one device, still joinable.
  await joins(other, code);
  await other.context().close();
  await laptop.context().close();
});
