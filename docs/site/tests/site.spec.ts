import { expect, test as base, type Page } from "@playwright/test";

// react-ui owns the family list and serves it at runtime, so a list change needs no
// site change. Check only this site's own entry and the link to React UI.
const projects = [
  ["annoterm", "https://filipgutica.github.io/annoterm/"],
  ["React UI", "https://filipgutica.github.io/react-ui/"],
] as const;
const test = base.extend<{ cleanPage: void }>({
  cleanPage: [
    async ({ context, page }, use) => {
      // The project menu asks react-ui's site for the family list on every load.
      await context.route("https://filipgutica.github.io/react-ui/projects.json", (route) =>
        route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: projects.map(([label, href]) => ({
            id: label.toLowerCase(),
            label,
            href,
            repository: href.replace("filipgutica.github.io", "github.com/filipgutica"),
          })),
        }),
      );
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (
          message.type() === "error" ||
          (/hydration/i.test(message.text()) && message.type() === "warning")
        )
          errors.push(message.text());
      });
      page.on("response", (response) => {
        if (
          response.url().startsWith("http://127.0.0.1:4176/") &&
          response.status() >= 400
        )
          errors.push(`${response.status()} ${response.url()}`);
      });
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

const load = async (page: Page, hash = "") => {
  await page.goto(`/annoterm/${hash}`);
  // Astro removes the attribute once the page's component has hydrated.
  await expect(page.locator("astro-island")).not.toHaveAttribute("ssr");
  await expect(
    page.getByRole("tab", { name: "Read", exact: true }),
  ).toBeVisible();
};
const noOverflow = async (page: Page) => {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
};
const projectTrigger = (page: Page) =>
  page.getByLabel("Project: annoterm", { exact: true });
const projectMenu = (page: Page) =>
  page.getByRole("navigation", { name: "Projects" });
// The shared header lists the family only while its menu is open. Closing it
// afterwards keeps the dropdown from covering the "On this page" toggle on narrow screens.
const checkProjectMenu = async (page: Page) => {
  const menu = projectMenu(page);
  await expect(menu).toBeHidden();
  await projectTrigger(page).click();
  await expect(menu).toBeVisible();
  for (const [label, href] of projects)
    await expect(
      menu.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("href", href);
  await expect(menu.locator('[aria-current="page"]')).toHaveText("annoterm");
  const box = await menu.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(
    await page.evaluate(() => innerWidth),
  );
  await projectTrigger(page).click();
  await expect(menu).toBeHidden();
};
const expectAtNativeAnchor = async (page: Page, id: string) => {
  await expect
    .poll(() =>
      page.locator(`#${id}`).evaluate((element) => {
        const inset =
          parseFloat(
            getComputedStyle(document.documentElement).scrollPaddingTop,
          ) || 0;
        const documentTop = element.getBoundingClientRect().top + scrollY;
        const maxScroll = document.documentElement.scrollHeight - innerHeight;
        const expectedTop =
          documentTop - Math.max(0, Math.min(documentTop - inset, maxScroll));
        return Math.abs(element.getBoundingClientRect().top - expectedTop);
      }),
    )
    .toBeLessThan(2);
};
const expectAtBottom = async (page: Page) => {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollHeight - innerHeight - scrollY,
      ),
    )
    .toBeLessThan(2);
};
const expectAnchorBeforeBottom = async (page: Page, id: string) => {
  await expect
    .poll(() =>
      page.locator(`#${id}`).evaluate((element) => {
        const root = document.documentElement;
        const inset = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
        const anchorScroll = element.getBoundingClientRect().top + scrollY - inset;
        return root.scrollHeight - innerHeight - anchorScroll;
      }),
    )
    .toBeGreaterThan(2);
};
const traverseHistory = async ({
  page,
  delta,
  hash,
}: {
  page: Page;
  delta: -1 | 1;
  hash: string;
}) => {
  await page.evaluate(
    ({ delta, hash }) =>
      new Promise<void>((resolve) => {
        // The URL changes before native history scrolling has completed.
        const onScrollEnd = () => {
          if (location.hash !== hash) return;
          document.removeEventListener("scrollend", onScrollEnd);
          resolve();
        };
        document.addEventListener("scrollend", onScrollEnd);
        history.go(delta);
      }),
    { delta, hash },
  );
};

for (const width of [320, 390, 768, 801, 1280]) {
  test(`responsive layout and capture sizing at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    // Copy, header links, and other quiet actions are 32px on desktop and 44px at tablet width.
    const target = width <= 800 ? 44 : 32;
    await load(page);
    await noOverflow(page);
    const header = page.locator(".fg-site-header");
    await expect(projectTrigger(page)).toBeVisible();
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText("Review Markdown in the terminal.");
    // The "On this page" toggle sits below the shared header at <=800px, and the
    // section rail sits beside the intro on desktop.
    const introAnchor = page.locator(width <= 800 ? ".fg-site-rail" : ".fg-site-header");
    const anchorBox = await introAnchor.boundingBox();
    const headingBox = await heading.boundingBox();
    const introGap = (headingBox?.y ?? Infinity) - (anchorBox?.y ?? 0) - (anchorBox?.height ?? 0);
    expect(introGap).toBeGreaterThanOrEqual(0);
    // The docs shell pads main by --space-6 (24px) below the stacked rail.
    expect(introGap).toBeLessThanOrEqual(width <= 800 ? 24 : 36);
    const siteLinks = header.getByRole("navigation", { name: "Site links" });
    if (width <= 640) {
      // Phones keep the header to one row; the Source fact and the footer keep both destinations.
      await expect(siteLinks).toBeHidden();
      await expect(
        page.locator(".fg-site-facts").getByRole("link", { name: "filipgutica/annoterm", exact: true }),
      ).toHaveAttribute("href", "https://github.com/filipgutica/annoterm");
      await expect(
        page.locator(".fg-site-footer").getByRole("link", { name: "Releases", exact: true }),
      ).toHaveAttribute("href", "https://github.com/filipgutica/annoterm/releases");
    } else {
      await expect(siteLinks.getByRole("link")).toHaveText(["GitHub", "Releases"]);
      await expect(siteLinks.getByRole("link", { name: "GitHub", exact: true })).toHaveAttribute(
        "href", "https://github.com/filipgutica/annoterm",
      );
      await expect(siteLinks.getByRole("link", { name: "Releases", exact: true })).toHaveAttribute(
        "href", "https://github.com/filipgutica/annoterm/releases",
      );
    }
    await expect(
      header.getByRole('button', { name: 'System theme', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    const documentationLink = page
      .getByRole("navigation", { name: "Documentation" })
      .getByRole("link", { name: "Full reference", exact: true });
    expect((await documentationLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    const command = page.locator('#install .fg-code-block').first();
    const copy = command.getByRole('button', { name: 'Copy code' });
    const blockBox = await command.boundingBox();
    const codeBox = await command.locator('pre').boundingBox();
    const copyBox = await copy.boundingBox();
    // JetBrains Mono and the terminal prompt need three lines at 320px, two on wider phones.
    // The code-block frame adds a 4px inset and a 1px border above and below the code.
    expect(blockBox?.height ?? Infinity).toBeLessThanOrEqual(width === 320 ? 96 : width <= 640 ? 74 : 60);
    expect(copyBox?.width ?? 0).toBeCloseTo(target, 0);
    expect(copyBox?.height ?? 0).toBeCloseTo(target, 0);
    expect(
      Math.abs(
        (codeBox?.y ?? 0) + (codeBox?.height ?? 0) / 2 -
          ((copyBox?.y ?? 0) + (copyBox?.height ?? 0) / 2),
      ),
    ).toBeLessThan(2);
    for (const block of await page.locator('#install .fg-code-block').all()) {
      const preBox = await block.locator('pre').boundingBox();
      const buttonBox = await block.getByRole('button', { name: 'Copy code' }).boundingBox();
      expect((preBox?.x ?? 0) + (preBox?.width ?? 0)).toBeLessThanOrEqual((buttonBox?.x ?? 0) + 1);
      expect(
        await block.locator('pre').evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
    }
    const frame = page.locator("#frame-read");
    // Below the library's 0.7 fit threshold, preserve readable text in a scrolling screen.
    const screen = frame.locator(".fg-capture__screen");
    await expect.poll(() => screen.evaluate((element) => {
      const term = element.querySelector<HTMLElement>(".term");
      if (!term) return false;
      const fits = element.clientWidth / term.offsetWidth >= 0.7;
      return fits
        ? term.getBoundingClientRect().width <= element.clientWidth + 1
        : getComputedStyle(term).transform === "none" && element.scrollWidth > element.clientWidth;
    })).toBe(true);
    await expect(frame.locator(".term")).toContainText("Retry policy");
    await expect(frame.locator(".term")).toContainText(
      "Retries use a fixed five-second delay.",
    );
    await checkProjectMenu(page);
    if (width <= 800)
      await page.getByRole("button", { name: /^On this page:/ }).click();
    await expect(
      page.getByRole("navigation", { name: "On this page" }),
    ).toBeVisible();
    await noOverflow(page);
  });
}

test("native anchor navigation, history, and scroll selection stay independent", async ({
  page,
}) => {
  // Keep Keys clear of the scroll limit; the bottom-of-page rule is checked separately.
  await page.setViewportSize({ width: 1280, height: 640 });
  await load(page);
  await expectAnchorBeforeBottom(page, "keys-title");
  const sectionNav = page.getByRole("navigation", { name: "On this page" });
  await sectionNav.getByRole("link", { name: "Commands", exact: true }).click();
  await expect(page).toHaveURL(/#commands-title$/);
  await expectAtNativeAnchor(page, "commands-title");
  await expect(
    sectionNav.getByRole("link", { name: "Commands", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  const historyBeforeScroll = await page.evaluate(() => history.length);
  await page
    .locator("#keys-title")
    .evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
  await expect(sectionNav.getByRole("link", { name: "Keys" })).toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(page).toHaveURL(/#commands-title$/);
  expect(await page.evaluate(() => history.length)).toBe(historyBeforeScroll);
  await sectionNav.getByRole("link", { name: "Good to know" }).click();
  await expect(page).toHaveURL(/#limits-title$/);
  await expectAtNativeAnchor(page, "limits-title");
  await traverseHistory({ page, delta: -1, hash: "#commands-title" });
  await expect(page).toHaveURL(/#commands-title$/);
  // A scrollend left over from the previous smooth scroll can settle
  // traverseHistory before Back has moved; wait for the anchor so Forward
  // always has a distance to scroll.
  await expectAtNativeAnchor(page, "commands-title");
  await traverseHistory({ page, delta: 1, hash: "#limits-title" });
  await expect(page).toHaveURL(/#limits-title$/);
  await expectAtNativeAnchor(page, "limits-title");
  await page
    .locator("#keys-title")
    .evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
  await expect(sectionNav.getByRole("link", { name: "Keys" })).toHaveAttribute(
    "aria-current",
    "location",
  );
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
  await expectAtBottom(page);
  await expect(
    sectionNav.getByRole("link", { name: "Good to know" }),
  ).toHaveAttribute("aria-current", "location");
});

test("initial deep links settle after all-capture SSR becomes tabs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await load(page, "#keys-title");
  await expectAnchorBeforeBottom(page, "keys-title");
  await expectAtNativeAnchor(page, "keys-title");
  await expect(
    page
      .getByRole("navigation", { name: "On this page" })
      .getByRole("link", { name: "Keys" }),
  ).toHaveAttribute("aria-current", "location");
});

test("the skip link scrolls back to the start of the content", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await load(page, "#keys-title");
  await expectAtNativeAnchor(page, "keys-title");
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  await expectAtNativeAnchor(page, "main");
});

test("capture deep links and hash history reveal the requested tab", async ({
  page,
}) => {
  await load(page, "#frame-mark");
  await expect(page.getByRole("tab", { name: "Comment", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#frame-mark")).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#frame-send";
  });
  await expect(
    page.getByRole("tab", { name: "Feedback", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#frame-send")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#frame-mark$/);
  await expect(page.getByRole("tab", { name: "Comment", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("library tabs support keyboard navigation and retained capture content", async ({
  page,
}) => {
  await load(page);
  await page.getByRole("tab", { name: "Read", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Comment", exact: true })).toBeFocused();
  await expect(page.locator("#frame-mark")).toBeVisible();
  await expect(page.locator("#frame-mark .term")).toContainText(
    "Explain why this uses a",
  );
  await expect(page.locator("#frame-mark .term")).toContainText(
    "fixed delay instead of",
  );
  await page.keyboard.press("End");
  await expect(
    page.getByRole("tab", { name: "Feedback", exact: true }),
  ).toBeFocused();
  await expect(page.locator("#frame-send .term")).toContainText(
    "Keep annotation identifiers in your response",
  );
  await page.keyboard.press("Home");
  await expect(
    page.getByRole("tab", { name: "Read", exact: true }),
  ).toBeFocused();
});

test("the full-size control opens the capture dialog and restores focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole("button", { name: "Expand Read capture at full size", exact: true });
  await expect(page.getByText("Expand capture", { exact: true })).toHaveCount(0);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Read capture" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".term")).toContainText("Retry policy");
  expect(
    await dialog
      .locator(".term")
      .evaluate((element) => getComputedStyle(element).transform),
  ).toBe("none");
  expect(
    await dialog
      .getByRole("region", { name: "Read capture" })
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await noOverflow(page);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  for (const key of ["Enter", "Space"]) {
    await page.keyboard.press(key);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
  }
});

test("drawer focus, dismissal, anchor destination, and desktop breakpoint", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole("button", { name: /^On this page:/ });
  await trigger.click();
  const drawer = page.getByRole("dialog", { name: "On this page" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("On this page", { exact: true }).filter({ visible: true })).toHaveCount(1);
  for (let index = 0; index < 14; index++) {
    await page.keyboard.press("Tab");
    expect(
      await drawer.evaluate(
        (element) => element.contains(document.activeElement) || !document.hasFocus(),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole("link", { name: "Commands", exact: true }).click();
  await expect(drawer).not.toBeVisible();
  await expect(page.locator("#commands-title")).toBeFocused();
  await expect(page).toHaveURL(/#commands-title$/);
  await expectAtNativeAnchor(page, "commands-title");
  await trigger.click();
  // The drawer is a <dialog>, and its backdrop is not an element.
  expect(
    await drawer.evaluate((element) => element.getBoundingClientRect().right),
  ).toBeLessThan(380);
  await page.mouse.click(380, 40);
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.setViewportSize({ width: 801, height: 900 });
  await expect(drawer).not.toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "On this page" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^On this page:/ }),
  ).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(trigger).toBeVisible();
  await noOverflow(page);
});

test("navigation focus survives both breakpoints without stealing content focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole("button", { name: /^On this page:/ });
  const firstSectionLink = page
    .getByRole("navigation", { name: "On this page" })
    .getByRole("link", { name: "Install", exact: true });
  await trigger.focus();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(firstSectionLink).toBeFocused();
  await page
    .getByRole("navigation", { name: "On this page" })
    .getByRole("link", { name: "Commands", exact: true })
    .focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "On this page" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(firstSectionLink).toBeFocused();
  const copy = page
    .locator("#install")
    .getByRole("button", { name: "Copy code" });
  await copy.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(copy).toBeFocused();
});

test("library code copying and syntax tokens work", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await load(page);
  const install = page.locator("#install");
  await install.getByRole("button", { name: "Copy code" }).click();
  await expect(install.getByRole("status")).toHaveText(
    "Code copied.",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "brew install filipgutica/tap/annoterm",
  );
  await expect
    .poll(() => install.locator(".fg-code-block__text > span[style]").count())
    .toBeGreaterThan(0);
  const commands = page.locator('section[aria-labelledby="commands-title"]');
  for (const command of [
    "annoterm copy-feedback README.md",
    "annoterm export README.md --output feedback.md",
    "annoterm --annotations review.json README.md",
  ]) {
    await commands.getByRole("button", { name: `Copy ${command}`, exact: true }).click();
    await expect(commands.getByRole("status")).toHaveText(`${command} copied.`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
  }
});

test("clipboard failure remains recoverable with readable code", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Denied for regression check");
        },
      },
    }),
  );
  await load(page);
  const install = page.locator("#install");
  await install.getByRole("button", { name: "Copy code" }).click();
  await expect(install.getByRole("status")).toHaveText(
    "Could not copy. Select the code to copy it.",
  );
  await expect(install.locator("code")).toHaveText(
    "brew install filipgutica/tap/annoterm",
  );
  await expect(
    install.getByRole("button", { name: "Copy code" }),
  ).toBeEnabled();
});

test("themes preserve saved choice, system changes, and cross-tab storage", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const picker = (target: Page) =>
    target.getByRole('group', { name: 'Color theme' });
  // System sets no attribute and the stylesheet follows the device, so check the
  // appearance that the page draws as well as the attribute.
  const expectTheme = async ({ choice, scheme }: { choice: "light" | "dark" | "system"; scheme: "light" | "dark" }) => {
    const html = page.locator("html");
    if (choice === "system") await expect(html).not.toHaveAttribute("data-theme");
    else await expect(html).toHaveAttribute("data-theme", choice);
    await expect(html).toHaveCSS("color-scheme", scheme);
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      scheme === "dark" ? "rgb(13, 16, 18)" : "rgb(244, 245, 246)",
    );
  };
  await load(page);
  await picker(page).getByRole('button', { name: 'Dark theme', exact: true }).click();
  await expectTheme({ choice: "dark", scheme: "dark" });
  expect(
    await page.evaluate(() => localStorage.getItem("tool-site-theme")),
  ).toBe("dark");
  await page.reload();
  await expect(picker(page).getByRole('button', { name: 'Dark theme', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await picker(page).getByRole('button', { name: 'Light theme', exact: true }).click();
  await expectTheme({ choice: "light", scheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await picker(page).getByRole('button', { name: 'System theme', exact: true }).click();
  await expectTheme({ choice: "system", scheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expectTheme({ choice: "system", scheme: "light" });
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 900 });
  await load(other);
  await picker(other).getByRole('button', { name: 'Dark theme', exact: true }).click();
  await expectTheme({ choice: "dark", scheme: "dark" });
  await expect(picker(page).getByRole('button', { name: 'Dark theme', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await other.close();
});

test("reduced motion disables smooth anchor scrolling", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load(page);
  expect(
    await page
      .locator("html")
      .evaluate((element) => getComputedStyle(element).scrollBehavior),
  ).toBe("auto");
  await expect(page.locator(".reveal-pending")).toHaveCount(0);
});

test('offscreen sections stay visible when motion preferences change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await load(page);
  const commands = page.locator('section[aria-labelledby="commands-title"]');
  await expect(commands).toHaveCSS('opacity', '1');
  await expect(page.locator('.reveal-pending')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(commands).toHaveCSS('opacity', '1');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(commands).toHaveCSS('opacity', '1');
});

// Protects the keys table's keycap rendering: every key cell shows its key in a
// <kbd>, never as code or plain text. It does not pin the list of keys, so the
// page copy can add or remove shortcuts.
test("shows each key as a keycap", async ({ page }) => {
  await load(page);
  const keys = page.locator('section[aria-labelledby="keys-title"] .fg-command-list__command');
  await expect(keys.locator("code")).toHaveCount(0);
  const count = await keys.count();
  expect(count).toBeGreaterThan(0);
  await expect(keys.locator("kbd")).toHaveCount(count);
  for (const text of await keys.locator("kbd").allTextContents())
    expect(text.trim()).not.toBe("");
});

// A local copy of the button drifts from the library's raise, hover, and press.
test("actions with the button fill are library buttons", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  for (const route of ["/annoterm/"]) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const strays = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("span"));
      probe.style.background = "var(--color-accent)";
      const fill = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [...document.querySelectorAll("a, button")]
        .filter(
          (element) =>
            getComputedStyle(element).backgroundColor === fill &&
            !element.closest(".fg-button"),
        )
        .map((element) => element.outerHTML.slice(0, 80));
    });
    expect(strays, route).toEqual([]);
  }
});
