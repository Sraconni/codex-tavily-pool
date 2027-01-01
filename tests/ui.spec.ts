import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };
import type { KeyRow, Snapshot, ComponentInfo, Change } from "../src/lib/api";

// Test data lives outside src. Production has no mock bridge or fallback keys.
const labels = ["日常搜索", "文档检索", "项目研究", "开发调试", "团队备用", "临时测试"];
const suffixes = ["A7F2", "C91D", "8B3E", "02AC", "F40B", "6EC1"];
const calls = [
  [129, 21, 8, 6, 3],
  [187, 92, 28, 25, 13],
  [308, 81, 53, 29, 37],
  [40, 8, 2, 1, 2],
  [618, 73, 57, 31, 24],
  [137, 36, 12, 9, 3],
];
const left = [824, 612, 358, 936, 128, 750];
const seconds = Math.floor(Date.now() / 1000);
const seed: KeyRow[] = labels.map((name, index) => ({
  id: index.toString().padStart(26, "0"),
  name,
  suffix: suffixes[index],
  enabled: index < 5,
  until: index === 4 ? seconds + 300 : 0,
  reason: index === 4 ? "authentication" : "",
  calls: calls[index] as KeyRow["calls"],
  meter: {
    Time: seconds,
    Status: "有效",
    Used: 1000 - left[index],
    Cap: 1000,
    PlanUsed: 1000 - left[index],
    PlanCap: 1000,
    ExtraUsed: 0,
    ExtraCap: 0,
    Plan: "Free",
  },
}));
const component: ComponentInfo = {
  codex: "C:\\Users\\Example\\.codex",
  active: true,
  manual: 6,
  current: true,
  found: 0,
  version: "",
  muted: false,
  conflicts: 0,
  configured: true,
  managed: true,
  migrate: false,
  custom: false,
  market: false,
  installed: false,
  web: true,
  owned: true,
  cleanup: false,
  stale: false,
  prefer: true,
  pref_owned: false,
  release: "2.4.3",
  bundled: "2.4.3",
  available: "",
  target: "",
  message: "",
  present: ["search", "sdk", "monitor", "entity", "research", "list"].map((n) => "tavily-" + n),
} as ComponentInfo;

async function open(page: Page, keys = seed, info = component) {
  await page.addInitScript(
    ({ keys, info }) => {
      function snapshot(): Snapshot {
        const live = keys.filter((k) => k.enabled && !k.until);
        return {
          revision: "fixture",
          keys,
          next: [0, 1, 0, 2, 3].map((i) => live[i % live.length]?.id ?? null) as Snapshot["next"],
          globalUntil: 0,
          globalReason: "",
          statsOnline: true,
          waitUntil: 0,
          cacheWarning: false,
          legacy: false,
        };
      }
      Object.assign(window, {
        isTauri: true,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" } },
          transformCallback: () => 1,
          invoke: async (cmd: string, payload: { change: Change; action: string }) => {
            if (cmd === "snapshot") return snapshot();
            if (cmd === "profile")
              return {
                data: "C:\\Users\\Example\\AppData\\Local\\io.github.sraconni.codex-tavily-pool\\data",
                isolated: false,
              };
            if (cmd === "component") {
              if (payload.action === "check")
                return {
                  ...info,
                  available: "2.5.1",
                  target: "a".repeat(40),
                  message: "GitHub 有新提交 aaaaaaaa。请确认版本后更新。",
                };
              if (payload.action === "test") return { ...info, message: "内置服务握手成功，工具 5/5。" };
              return info;
            }
            if (cmd === "change_key") {
              const c = payload.change;
              if (c.kind === "add") {
                keys.push({
                  id: "a".repeat(32),
                  enabled: c.enabled,
                  name: c.name,
                  suffix: c.token.slice(-4),
                  meter: null,
                  until: 0,
                  reason: "",
                  calls: [0, 0, 0, 0, 0],
                });
              } else if (c.kind === "delete") keys = keys.filter((k) => k.id !== c.id);
              else {
                const key = keys.find((k) => k.id === c.id)!;
                key.enabled = c.enabled;
                if (c.kind === "edit") key.name = c.name;
              }
              return snapshot();
            }
            if (cmd === "check_key") {
              await new Promise((r) => setTimeout(r, 240));
              return { snapshot: snapshot(), completed: true };
            }
            if (cmd === "choose_import") return { receipt: "preview", count: 4, skipped: 1 };
            if (cmd === "finish_import" || cmd === "stop_check") return;
            if (cmd === "plugin:window|is_maximized") return false;
            if (cmd.startsWith("plugin:")) return 1;
            throw new Error("Unexpected IPC action: " + cmd);
          },
        },
      });
    },
    { keys, info },
  );
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "密钥池" })).toBeVisible();
  // The rail hides secondary markers at small widths, but the profile must have loaded.
  await expect(page.locator(".nav-item .status-dot")).toHaveCount(1);
  if ((page.viewportSize()?.width ?? 0) >= 900) {
    await expect(page.locator(".nav-item .status-dot")).toBeVisible();
  }
}
async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  await expect(page.locator("main.page")).toHaveCSS("opacity", "1");
  await page.screenshot({ path: `build/previews/${name}.png`, animations: "disabled" });
}
async function fits(page: Page) {
  // Motion begins with a 20px translation. Check actual bounds once it settles.
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          [
            ...document.querySelectorAll(
              ".shell,.workspace,.pool-inner,.detail-pane,.detail-scroll,.list-scroll,.secondary-page,.key-table, .header-actions, .usage-heading, .toolbar, .dialog-content, .setting-row, .inventory, .detail-actions, .summary, .summary > div, .page-header, .nav-item, .key-table td:nth-child(4), .key-table th:nth-child(4), .stat-table th, .detail-name, .feature-line, .action-row, .tool-calls, .license-row, .channel-bar",
            ),
          ]
            .filter((x) => {
              const r = x.getBoundingClientRect();
              return (
                r.width > 0 && (x.scrollWidth > x.clientWidth + 2 || r.left < -1 || r.right > innerWidth + 1)
              );
            })
            .map((x) => ({
              name: x.className || x.tagName + " " + x.textContent?.slice(0, 24),
              overflow: x.scrollWidth - x.clientWidth,
              right: x.getBoundingClientRect().right - innerWidth,
            })),
        ),
      { timeout: 1200 },
    )
    .toEqual([]);
}

test("list, details, stats, setup and settings at desktop widths", async ({ page }) => {
  await open(page);
  await expect(page.locator(".key-table tbody tr")).toHaveCount(6);
  await fits(page);
  await shot(page, "pool");
  await page.getByRole("button", { name: /日常搜索，尾号/ }).click();
  await expect(page.getByLabel("密钥详情")).toBeVisible();
  await shot(page, "detail");
  await page.getByRole("button", { name: /文档检索，尾号/ }).click();
  await expect(page.locator(".detail-pane h2")).toHaveText("文档检索");
  for (const [width, height] of [
    [760, 520],
    [900, 610],
    [1024, 680],
    [1200, 730],
    [1450, 850],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    await fits(page);
    if (width === 760 || width === 1450) await shot(page, "split-" + width);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".detail-pane")).toHaveCount(0);
  await page.setViewportSize({ width: 1100, height: 740 });
  for (const [label, file] of [
    ["调用统计", "stats"],
    ["MCP 服务", "mcp"],
    ["Skills", "skills"],
    ["设置", "settings"],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await expect(page.locator("h1")).toHaveText(label);
    await shot(page, file);
    await fits(page);
    await page.setViewportSize({ width: 760, height: 520 });
    await fits(page);
    await page.setViewportSize({ width: 1100, height: 740 });
  }
  await page.getByRole("button", { name: "深色" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "密钥池", exact: true }).click();
  await shot(page, "dark");
  await page.setViewportSize({ width: 760, height: 520 });
  await shot(page, "small");
  await fits(page);
});

test("plain icons follow rotation and keep the app mark distinct", async ({ page }) => {
  await open(page);
  const color = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).color);
  const muted = await color(".key-button .mask");
  const active = await color(".next-text");
  expect(active).not.toBe(muted);
  const checkIcons = async (selector: string, colors: string[]) => {
    const icons = page.locator(selector);
    await expect(icons.locator("svg")).toHaveCount(colors.length);
    const actual = await icons.evaluateAll((items) =>
      items.map((item) => {
        const style = getComputedStyle(item);
        return [
          getComputedStyle(item.querySelector("svg")!).color,
          style.backgroundColor,
          style.backgroundImage,
        ];
      }),
    );
    expect(actual).toEqual(colors.map((tone) => [tone, "rgba(0, 0, 0, 0)", "none"]));
  };
  await checkIcons(".key-button .avatar", [active, muted, muted, muted, muted, muted]);
  await page.getByRole("switch", { name: "启用 日常搜索" }).click();
  await expect(page.locator(".next-text")).toHaveText("文档检索");
  await checkIcons(".key-button .avatar", [muted, active, muted, muted, muted, muted]);
  await page.locator(".key-button").nth(1).click();
  await checkIcons(".detail-name .avatar", [active]);
  for (const [label, count] of [
    ["MCP 服务", 5],
    ["Skills", 6],
  ] as const) {
    await button(page, label).click();
    await expect(page.locator(".feature-line .action-row")).toBeVisible();
    await checkIcons(".inventory .avatar", Array(count).fill(muted));
    for (const action of await page.locator(".action-row button").all()) {
      await expect(action.locator("svg")).toHaveCSS(
        "color",
        await action.evaluate((el) => getComputedStyle(el).color),
      );
    }
  }
  await button(page, "设置").click();
  const mark = page.locator(".titlebar .app-mark");
  await expect(mark).toHaveClass(/kubai-icon-key-round-sync/);
  await expect(mark).toHaveCSS("color", "rgb(73, 107, 250)");
  await expect(mark).toHaveCSS("background-image", "none");
});

test("usage pairs each tool with its count and next key, and opens the sorted key's breakdown", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator(".summary strong")).toHaveText(["5 / 6", "日常搜索"]);
  await button(page, "调用统计").click();
  await expect(page.locator(".usage-total strong")).toHaveText("2,073");
  const tools = page.locator(".tool-usage");
  await expect(tools.locator("tbody td:first-child")).toHaveText([
    "搜索",
    "提取",
    "站点地图",
    "抓取",
    "研究",
  ]);
  await expect(tools.locator(".tool-calls span")).toHaveText(["1,419", "311", "160", "101", "82"]);
  await expect(tools.locator("tbody td:last-child")).toHaveText([
    "日常搜索",
    "文档检索",
    "日常搜索",
    "项目研究",
    "开发调试",
  ]);
  const first = page.locator(".per-key .usage-key").first();
  await expect(first).toHaveText("团队备用");
  await button(page, "合计").click();
  await expect(first).toHaveText("开发调试");
  await first.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("开发调试");
  await expect(dialog.locator(".channel-bar strong")).toHaveText(["40", "8", "2", "1", "2"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(first).toBeFocused();
  await expect(page.locator("th[aria-sort=ascending]")).toHaveText("合计");
});

test("empty usage has zero-width bars and no misleading next key", async ({ page }) => {
  await open(page, []);
  await button(page, "调用统计").click();
  await expect(page.locator(".usage-total strong")).toHaveText("0");
  await expect(page.locator(".tool-usage .mini-meter i")).toHaveCount(5);
  for (const bar of await page.locator(".tool-usage .mini-meter i").all()) {
    await expect(bar).toHaveCSS("width", "0px");
  }
  await expect(page.locator(".per-key")).toHaveCount(0);
  await expect(page.locator(".statistics")).toContainText("还没有调用记录");
});

test("Skills keeps partial installs visible and gates removal behind the menu and confirmation", async ({
  page,
}) => {
  await open(page, seed, {
    ...component,
    manual: 5,
    present: component.present.filter((name) => name !== "tavily-list"),
  });
  await button(page, "Skills").click();
  await expect(page.locator(".skill-row").filter({ hasText: "tavily-list" })).toContainText("缺失");
  await expect(page.locator(".skill-row .flag")).toHaveCount(5);
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await button(page, "更多操作").press("Enter");
  await page.getByRole("menuitem", { name: "移除 Skills" }).press("Enter");
  await expect(page.getByRole("dialog")).toContainText("不会移除密钥");
  await button(page, "取消").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button(page, "更多操作")).toBeFocused();
  await button(page, "更多操作").evaluate((element: HTMLButtonElement) => element.click());
  await expect(page.getByRole("menuitem", { name: "刷新状态" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect(page.locator(".skill-row")).toHaveCount(6);
});

test("action menus tolerate WebView2's momentary blur but dismiss on window switches", async ({ page }) => {
  await open(page);
  await button(page, "MCP 服务").click();
  const more = button(page, "更多操作");
  const remove = page.getByRole("menuitem", { name: "卸载本地 MCP" });
  await more.click();
  await remove.evaluate((item) => {
    item.focus();
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    window.dispatchEvent(new Event("blur"));
    Reflect.deleteProperty(document, "hasFocus");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(button(page, "确认卸载")).toBeVisible();
  await button(page, "取消").click();
  await expect(more).toBeFocused();
  await more.click();
  await expect(remove).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    window.dispatchEvent(new Event("blur"));
  });
  await expect(remove).toHaveCount(0);
  await page.evaluate(() => Reflect.deleteProperty(document, "hasFocus"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("search, filter, manual usage, rotate, edit, cancel deletion, import preview", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+f");
  const search = page.getByLabel("搜索名称或尾号");
  await expect(search).toBeFocused();
  await search.fill("c91");
  await expect(page.locator(".key-table tbody tr")).toHaveCount(1);
  await search.fill("tvly-test-redaction");
  await expect(search).toHaveValue("");
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: "冷却中" }).click();
  await expect(page.locator(".key-table tbody tr")).toHaveCount(1);
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: "全部状态" }).click();
  await page.getByRole("switch", { name: "启用 日常搜索" }).click();
  await expect(page.locator(".next-text")).toHaveText("文档检索");
  await page.getByRole("button", { name: "检测全部" }).click();
  await page.getByRole("button", { name: "停止检测" }).click();
  await expect(page.locator(".batch-status")).toBeHidden();
  await page.getByRole("button", { name: /文档检索，尾号/ }).click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByLabel("密钥名称").fill("研发文档");
  await page.getByText("保存修改", { exact: true }).click();
  await expect(page.locator(".detail-name h2")).toHaveText("研发文档");
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("button", { name: "取消" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "导入 TXT" }).click();
  await expect(page.getByRole("dialog")).toContainText("4 把");
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.locator(".key-table tbody tr")).toHaveCount(6);
});

test("first launch and guarded last key", async ({ page }) => {
  await open(page, [], {
    ...component,
    current: false,
    active: false,
    custom: true,
    managed: false,
    owned: false,
    manual: 0,
    present: [],
  });
  await shot(page, "welcome");
  await page.getByRole("button", { name: "添加密钥", exact: true }).click();
  await shot(page, "form");
  await page.getByLabel("API Key").fill("tvly-simulated-only-5441");
  await page.getByRole("button", { name: "保存密钥" }).click();
  await expect(page.getByText("•••• 5441", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("simulated-only");
  await page.getByRole("switch").click();
  await expect(page.getByRole("dialog")).toContainText("停用最后一把");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "MCP 服务" }).click();
  await expect(page.getByRole("button", { name: "安装并启用" })).toBeDisabled();
});

test("animated Kubai trigger, reduced motion and confirmation boundaries", async ({ page }) => {
  await open(page);
  const mark = page.locator(".titlebar .app-mark");
  const resting = await mark.innerHTML();
  await mark.hover();
  await expect.poll(() => mark.innerHTML(), { intervals: [50, 75, 125] }).not.toBe(resting);
  const gear = page.getByRole("button", { name: "设置", exact: true });
  const svg = gear.locator("svg");
  const still = await svg.innerHTML();
  await gear.hover({ position: { x: 60, y: 16 } });
  await expect.poll(async () => svg.innerHTML(), { intervals: [50, 75, 125] }).not.toBe(still);
  await gear.click();
  await page.getByRole("switch", { name: "图标动画与页面过渡" }).click();
  await page.mouse.move(400, 420);
  await page.waitForTimeout(200);
  const quiet = await svg.innerHTML();
  await gear.hover();
  await page.waitForTimeout(140);
  expect(await svg.innerHTML()).toBe(quiet);
  const quietMark = await mark.innerHTML();
  await mark.hover();
  await page.waitForTimeout(140);
  expect(await mark.innerHTML()).toBe(quietMark);
  await page.getByRole("button", { name: "MCP 服务" }).click();
  await expect(page.getByRole("switch", { name: "优先使用 Tavily" })).toBeDisabled();
  await page.getByRole("button", { name: "检测服务" }).click();
  await expect(page.getByText(/工具 5\/5/)).toBeVisible();
  await button(page, "更多操作").click();
  await page.getByRole("menuitem", { name: "卸载本地 MCP" }).click();
  await expect(page.getByRole("dialog")).toContainText("均会保留");
  await page.getByRole("button", { name: "取消" }).click();
  await page.getByRole("button", { name: "Skills", exact: true }).click();
  await page.getByRole("button", { name: "检查更新" }).click();
  await page.getByRole("button", { name: /更新至/ }).click();
  await expect(page.getByRole("dialog")).toContainText("aaaaaaaa");
});

test("full vault, small window, long labels, scrolling and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 520 });
  const many = Array.from({ length: 64 }, (_, i) => ({
    ...seed[i % seed.length],
    id: i.toString(16).padStart(32, "0"),
    suffix: i.toString(16).padStart(4, "0"),
    name: "知识库与长项目名称".repeat(2) + String(i + 1).padStart(2, "0"),
    calls: [98765, 11230, 45, 2134, 39] as KeyRow["calls"],
  }));
  await open(page, many);
  await expect(page.locator(".key-button")).toHaveCount(64);
  await expect(page.getByRole("button", { name: "添加密钥" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "导入 TXT" })).toBeDisabled();
  await fits(page);
  await page.locator(".key-button").last().click();
  await expect(page.locator(".detail-name h2")).toHaveText(many[63].name);
  await fits(page);
  await page.keyboard.press("Control+f");
  await page.getByLabel("搜索名称或尾号").fill("0003");
  await expect(page.locator(".detail-pane")).toHaveCount(0);
  await expect(page.locator(".key-button")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".key-button")).toHaveCount(64);
  await page.getByRole("button", { name: "调用统计" }).click();
  await page.getByRole("button", { name: "合计" }).click();
  await expect(page.locator("th[aria-sort=ascending]")).toHaveText("合计");
  await fits(page);
  await page.setViewportSize({ width: 1100, height: 740 });
  await page.getByRole("button", { name: "收起侧栏" }).click();
  await expect(page.locator(".shell")).toHaveAttribute("data-collapsed", "true");
  await page.reload();
  await expect(page.locator(".shell")).toHaveAttribute("data-collapsed", "true");
  await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
});

test("system appearance and accessibility settings override motion", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await open(page);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator("html")).toHaveClass(/still/);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const motion = page.getByRole("switch", { name: "图标动画与页面过渡" });
  await expect(motion).toBeDisabled();
  await expect(motion).toHaveAccessibleDescription("系统设置已减少动态效果。");
  await page.getByRole("button", { name: "浅色", exact: true }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "使用帮助", exact: true }).first().click();
  await expect(page.getByRole("dialog")).toContainText("管理器与本地 MCP");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("custom instructions, migration, partial failure and cleanup remain distinct", async ({ page }) => {
  await open(page, seed, {
    ...component,
    market: true,
    manual: 0,
    present: [],
    owned: false,
    release: "",
    version: "2.3.0",
    migrate: true,
    current: false,
  });
  await page.getByRole("button", { name: "MCP 服务", exact: true }).click();
  await page.getByRole("button", { name: "迁移并启用" }).click();
  await expect(page.getByRole("dialog")).toContainText("旧服务脚本");
  await page.getByRole("button", { name: "取消" }).click();
  await page.getByRole("button", { name: "Skills", exact: true }).click();
  await expect(page.getByRole("button", { name: /离线安装/ })).toHaveCount(0);
  await page.getByRole("button", { name: "切换到 GitHub" }).click();
  await expect(page.getByRole("dialog")).toContainText("卸载市场版");
  await page.evaluate((completed) => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prev = bridge.invoke;
    bridge.invoke = async (cmd: string, args: { action: string }) => {
      if (cmd === "component") {
        if (args.action === "github-switch") throw "GitHub Skills 已安装，旧插件待清理。";
        if (args.action === "inspect") return { ...completed, cleanup: true };
      }
      return prev(cmd, args);
    };
  }, component);
  await page.getByRole("button", { name: "卸载插件并迁移" }).click();
  await expect(page.getByRole("alert")).toContainText("待清理");
  await expect(page.getByRole("button", { name: "完成清理" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "卸载插件并迁移" })).toHaveCount(0);
});

test("failed reads lock the key list without reflecting untrusted error payloads", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prev = bridge.invoke;
    bridge.invoke = async (cmd: string, args: unknown) => {
      if (cmd === "snapshot") throw "error: tvly-invalid-local-fixture";
      return prev(cmd, args);
    };
  });
  await page.keyboard.press("F5");
  await expect(page.getByText("密钥库无法打开")).toBeVisible();
  await expect(page.getByRole("button", { name: "添加密钥" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("tvly-invalid");
  await expect(page.locator("body")).not.toContainText("日常搜索");
});

test("high scaling on a small work area keeps forms and actions accessible", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 420 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await fits(page);
  await page.locator(".key-button").first().click();
  await expect(page.locator(".pool-pane")).toBeHidden();
  await expect(page.getByRole("button", { name: "检测密钥" })).toBeInViewport();
  await fits(page);
  await page.keyboard.press("Control+f");
  await expect(page.getByLabel("搜索名称或尾号")).toBeFocused();
  await page.getByRole("button", { name: "添加密钥", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeInViewport();
  await page.getByRole("button", { name: "取消" }).click();
  for (const label of ["调用统计", "Skills", "MCP 服务", "设置"]) {
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await expect(page.locator("h1")).toHaveText(label);
    await fits(page);
  }
});

const englishKeys = seed.map((key, i) => ({
  ...key,
  name: ["Daily search", "Documentation", "Research", "Development", "Team backup", "Temporary"][i],
}));
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function switchToEnglish(page: Page) {
  await button(page, "设置").click();
  await expect(button(page, "简体中文")).toHaveAttribute("aria-pressed", "true");
  await button(page, "English").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("h1")).toHaveText("Settings");
  await expect(button(page, "English")).toHaveAttribute("aria-pressed", "true");
}
async function englishOnly(page: Page) {
  // Only the language switch is deliberately bilingual. Use English fixture
  // names here, and test user-supplied Chinese names separately.
  const leftover = await page.evaluate(() => {
    const copy = [
      document.body.innerText,
      ...Array.from(document.querySelectorAll("[aria-label], [placeholder]"), (e) =>
        [e.getAttribute("aria-label"), e.getAttribute("placeholder")].join(" "),
      ),
    ].join("\n");
    return copy
      .replaceAll("简体中文", "")
      .split("\n")
      .filter((line) => /\p{Script=Han}/u.test(line));
  });
  expect(leftover).toEqual([]);
}
test("English pages, navigation, translated meter status and responsive layout", async ({ page }) => {
  test.setTimeout(45000);
  await open(page, englishKeys);
  await switchToEnglish(page);
  const sizes = [
    [1100, 740],
    [760, 520],
    [640, 420],
    [900, 620],
    [1450, 820],
  ];
  for (const [label, file] of [
    ["Settings", "settings-en"],
    ["Key pool", "pool-en"],
    ["Usage", "stats-en"],
    ["MCP server", "mcp-en"],
    ["Skills", "skills-en"],
  ]) {
    await button(page, label).first().click();
    await expect(page.locator("h1")).toHaveText(label);
    await englishOnly(page);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await fits(page);
      if (width === 1100) await shot(page, file);
      if (width === 640 && (file === "stats-en" || file === "pool-en")) await shot(page, file + "-small");
    }
    await page.setViewportSize({ width: 1100, height: 740 });
  }
  await button(page, "Key pool").click();
  await expect(page.locator(".next-text")).toHaveText("Daily search");
  await button(page, "Daily search, ending in A7F2").click();
  await expect(page.getByLabel("Key details", { exact: true })).toBeVisible();
  await expect(page.locator(".detail-pane")).toContainText("Next in line");
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await fits(page);
    await expect(button(page, "Check key")).toBeInViewport();
    await englishOnly(page);
    if (width === 1100 || width === 760 || width === 640) await shot(page, "detail-en-" + width);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: "Cooling down" }).click();
  await expect(page.locator(".key-button")).toHaveCount(1);
  await page.locator(".key-button").click();
  await expect(page.locator(".detail-pane")).toContainText("Authentication failed. Paused until");
  await englishOnly(page);
  await button(page, "Edit").click();
  await expect(page.getByLabel("Key name")).toHaveValue("Team backup");
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Delete").click();
  await expect(page.getByRole("dialog")).toContainText("The key stays valid");
  await button(page, "Cancel").click();
});
test("English actions, import, validation, refresh and setup feedback", async ({ page }) => {
  await open(page, []);
  await switchToEnglish(page);
  await button(page, "Key pool").click();
  await expect(page.getByText("Add your first Tavily key")).toBeVisible();
  await shot(page, "welcome-en");
  await button(page, "Add key").click();
  await expect(page.getByLabel("Key name")).toHaveValue("Key 01");
  await button(page, "Save key").click();
  await expect(page.getByRole("alert")).toContainText("complete key");
  await englishOnly(page);
  await page.getByLabel("API Key", { exact: true }).fill("tvly-simulated-only-A725");
  await button(page, "Save key").click();
  await expect(page.locator(".toast")).toHaveText("Key added");
  await expect(page.locator("body")).not.toContainText("simulated-only");
  await page.getByRole("switch", { name: "Enable Key 01" }).click();
  await expect(page.getByRole("dialog")).toContainText("last active key");
  await button(page, "Cancel").click();
  await button(page, "Import TXT").click();
  await expect(page.getByRole("dialog")).toContainText("Add and enable 4 new keys");
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Check all").click();
  await expect(page.locator(".toast").filter({ hasText: "Checked 1" })).toBeVisible();
  await button(page, "MCP server").click();
  await button(page, "Test server").click();
  await expect(page.getByText(/5\/5 tools verified/)).toBeVisible();
  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: "Uninstall MCP" }).click();
  await expect(page.getByRole("dialog")).toContainText("will be kept");
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Skills").click();
  await button(page, "Check for updates").click();
  await expect(page.getByText(/New GitHub commit aaaaaaaa/)).toBeVisible();
  await button(page, "Update to 2.5.1").click();
  await expect(page.getByRole("dialog")).toContainText("Install verified version 2.5.1");
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Help").first().click();
  await expect(page.getByRole("dialog")).toContainText("Keys and rotation");
  await englishOnly(page);
  await fits(page);
  await shot(page, "help-en");
  await button(page, "Got it").click();
});
test("language survives restart without translating key names, errors switch live", async ({ page }) => {
  await open(page, [{ ...seed[0], name: "可用" }]);
  await switchToEnglish(page);
  await button(page, "Dark").click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator(".next-text")).toHaveText("可用");
  await expect(page.locator("td .flag")).toHaveText("Ready");
  await button(page, "可用, ending in A7F2").click();
  await expect(page.locator(".detail-name h2")).toHaveText("可用");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prev = bridge.invoke;
    bridge.invoke = async (cmd: string, args: unknown) => {
      if (cmd === "snapshot") throw "数据已在其他窗口变更。请刷新后重试，未覆盖原文件。";
      return prev(cmd, args);
    };
  });
  await page.keyboard.press("F5");
  await expect(page.locator("main")).toContainText("Another window changed this data");
  await button(page, "Settings").click();
  await button(page, "简体中文").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await button(page, "密钥池").click();
  await expect(page.locator("main")).toContainText("数据已在其他窗口变更");
  await page.reload();
  await expect(page.locator("h1")).toHaveText("密钥池");
  await expect(page.locator(".next-text")).toHaveText("可用");
});

test("plain browsers have no vault UI and offer guidance in both languages", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("本地密钥库");
  await expect(page.locator("p[lang=en]")).toContainText("Windows desktop app");
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.locator("input")).toHaveCount(0);
});

test("unrecognized preferences fall back to Chinese without losing theme or motion", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("tavily-pool-appearance"))
      localStorage.setItem(
        "tavily-pool-appearance",
        JSON.stringify({ theme: "dark", language: "other", motion: false }),
      );
  });
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator("html")).toHaveClass(/still/);
  await switchToEnglish(page);
  await expect(button(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("switch", { name: "Icon animations and page transitions" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await button(page, "Key pool").click();
  await shot(page, "dark-en");
});

test("English disclosures, failure recovery and setup confirmation stay readable on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 420 });
  await open(page, englishKeys, {
    ...component,
    market: true,
    manual: 0,
    present: [],
    owned: false,
    release: "",
    version: "2.3.0",
    migrate: true,
    current: false,
    prefer: false,
    muted: false,
    stale: true,
  });
  await switchToEnglish(page);
  await button(page, "MCP server").click();
  await expect(button(page, "Migrate and enable")).toBeVisible();
  await expect(page.getByText("Legacy runtime")).toBeVisible();
  await englishOnly(page);
  await button(page, "Migrate and enable").click();
  await expect(page.getByRole("dialog")).toContainText("Your vault, rotation position and usage history");
  await expect(page.getByRole("dialog")).toContainText("AGENTS.md");
  await fits(page);
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Skills").click();
  await button(page, "Switch to GitHub").click();
  await expect(page.getByRole("dialog")).toContainText("other devices");
  await englishOnly(page);
  await fits(page);
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prev = bridge.invoke;
    bridge.invoke = async (cmd: string, args: { action: string }) => {
      if (cmd === "component" && args.action === "github-switch")
        throw "Codex 未确认卸载。已撤销本次 Skills 安装，请检查登录和团队权限。";
      return prev(cmd, args);
    };
  });
  await button(page, "Uninstall plugin and switch").click();
  await expect(page.getByRole("alert")).toContainText("rolled back");
  await expect(button(page, "Switch to GitHub")).toBeEnabled();
  await englishOnly(page);
  await fits(page);
});

test("Settings keeps paths selectable, explains encryption and links to MCP", async ({ page }) => {
  await open(page);
  await button(page, "设置").click();
  const appearance = page.getByRole("region", { name: "外观" });
  await expect(appearance.locator("p")).toHaveCount(0);
  await expect(appearance.getByRole("group", { name: "界面语言" })).toBeVisible();
  await expect(appearance.getByRole("group", { name: "窗口主题" })).toBeVisible();
  const local = page.getByRole("region", { name: "本机数据" });
  const paths = local.locator(".selectable");
  await expect(paths).toHaveText([
    "C:\\Users\\Example\\AppData\\Local\\io.github.sraconni.codex-tavily-pool\\data",
    component.codex,
  ]);
  await expect(paths.first()).toHaveCSS("user-select", "text");
  await appearance.getByRole("switch").press("Tab");
  await expect(local.getByText("已加密", { exact: true })).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("Windows DPAPI");
  await page.keyboard.press("Escape");
  await button(page, "English").click();
  await page.getByText("Encrypted", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText("DPAPI");
  await button(page, "Manage MCP").click();
  await expect(page.locator("h1")).toHaveText("MCP server");
});

test("About and Credits are separate and open the three documented links", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const previous = bridge.invoke;
    bridge.aboutLinks = [];
    bridge.invoke = (cmd: string, args: { url: string }) => {
      if (cmd !== "open_about_link") return previous(cmd, args);
      bridge.aboutLinks.push(args.url);
      return Promise.resolve(bridge.aboutLinks.length <= 3);
    };
  });
  const expected = [
    "https://github.com/Sraconni/codex-tavily-pool",
    "https://icons.kubai.design/",
    "https://github.com/kubai087/kubai-icons",
  ];
  const initial = page.url();
  await button(page, "设置").click();
  const about = page.getByRole("region", { name: "关于" });
  await expect(about).toBeVisible();
  await expect(page.getByText("图标动画与页面过渡", { exact: true })).toBeVisible();
  await expect(page.locator(".settings")).not.toContainText("Kubai 图标");
  const credits = page.getByRole("region", { name: "致谢" });
  await expect(credits).toBeInViewport({ ratio: 1 });
  await expect(credits.getByText("codex-tavily-pool")).toHaveCount(0);
  await expect(about.locator("strong")).toHaveText("codex-tavily-pool");
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  await expect(about.locator("p")).toHaveText(`版本 ${manifest.version} · Windows x64`);
  await expect(about.getByRole("button", { name: "GPL-3.0 协议" }).locator("svg")).toHaveCount(2);
  await expect(about).not.toContainText("Kubai Icons");
  await expect(credits.locator("strong")).toHaveText("Kubai Icons");
  await expect(credits.locator("p")).toHaveText("MIT 协议");
  await expect(about.getByRole("link")).toHaveText(["GitHub"]);
  await expect(credits.getByRole("link")).toHaveText(["官方网站", "GitHub"]);
  const checkLicenseRows = async () => {
    const entries = page.locator(".settings .license-row");
    await expect(entries).toHaveCount(2);
    const positions = await entries.evaluateAll((items) =>
      items.map((item) => {
        const row = item.previousElementSibling!;
        const project = row.getBoundingClientRect();
        const button = item.getBoundingClientRect();
        const name = row.querySelector("strong")!.getBoundingClientRect();
        const github = row.querySelector("a:last-child")!.getBoundingClientRect();
        return {
          name: name.left,
          github: github.right,
          below: button.top >= project.bottom,
          fullWidth: button.width === project.width,
          aligned: name.left === button.left,
          height: button.height,
        };
      }),
    );
    expect(positions[0]).toMatchObject({ below: true, fullWidth: true, aligned: true });
    expect(positions[0].height).toBeGreaterThanOrEqual(40);
    expect(positions[0]).toEqual(positions[1]);
  };
  await checkLicenseRows();
  const links = about.or(credits).getByRole("link");
  for (const [i, url] of expected.entries()) {
    const link = links.nth(i);
    await expect(link.locator("svg")).toBeVisible();
    await expect(link).toHaveAttribute("href", url);
    await expect(link).toHaveAttribute("title", "在默认浏览器中打开\n" + url);
    await expect(link).toBeInViewport({ ratio: 1 });
    if (i !== 1) await link.click();
    else {
      await link.focus();
      await page.keyboard.press("Enter");
    }
  }
  await expect
    .poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.aboutLinks))
    .toEqual(expected);
  expect(page.url()).toBe(initial);
  await expect(page.getByRole("button", { name: "使用帮助", exact: true })).toHaveCount(1);
  await expect(about.getByRole("button")).toHaveText("GPL-3.0 协议");
  await page.locator(".titlebar").getByRole("button", { name: "使用帮助" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "English").click();
  await expect(page.getByText("Icon animations and page transitions", { exact: true })).toBeVisible();
  await button(page, "Dark").click();
  const enAbout = page.getByRole("region", { name: "About" });
  await expect(enAbout.getByRole("link")).toHaveText(["GitHub"]);
  await expect(enAbout).not.toContainText("Kubai Icons");
  await expect(enAbout.locator("p")).toHaveText(`Version ${manifest.version} · Windows x64`);
  await expect(page.getByRole("button", { name: "Help", exact: true })).toHaveCount(1);
  await expect(enAbout.getByRole("button")).toHaveText("GPL-3.0 License");
  const en = page.getByRole("region", { name: "Credits" });
  await expect(en.getByText("MIT License")).toBeVisible();
  await expect(en.getByRole("link")).toHaveText(["Website", "GitHub"]);
  await expect(en.getByRole("link", { name: "Kubai Icons · Website" })).toHaveAttribute("href", expected[1]);
  await expect(en).toBeInViewport({ ratio: 1 });
  await checkLicenseRows();
  await shot(page, "about-en-dark");
  await page.setViewportSize({ width: 640, height: 420 });
  await en.getByRole("link").last().scrollIntoViewIfNeeded();
  await fits(page);
  await checkLicenseRows();
  await expect(enAbout.getByRole("link")).toBeInViewport();
  await expect(en.getByRole("link").last()).toBeInViewport();
  await shot(page, "about-en-small");
  await en.getByRole("link").first().click();
  await expect(page.locator(".toast")).toContainText("default browser settings");
  expect(page.url()).toBe(initial);
});

test("license reader uses the complete local texts in both languages", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "127.0.0.1") external.push(request.url());
  });
  await open(page);
  await button(page, "设置").click();
  const dialog = page.getByRole("dialog");
  const text = dialog.locator("pre");
  const content = (file: string) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const license = content("LICENSE");
  const notices = content("THIRD-PARTY-NOTICES.txt");
  await button(page, "GPL-3.0 协议").click();
  await expect(dialog).toHaveAccessibleName("GPL-3.0 协议");
  await expect.poll(() => text.textContent()).toBe(license);
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button(page, "GPL-3.0 协议")).toBeFocused();
  await button(page, "第三方开源许可").click();
  await expect.poll(() => text.textContent()).toBe(notices);
  const find = dialog.getByRole("searchbox");
  await find.fill("webview2loaderstatic.lib");
  await expect(text.locator("mark")).toHaveText(/WebView2LoaderStatic\.lib/i);
  await expect(text.locator("mark")).toBeInViewport();
  await expect.poll(() => text.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await find.fill("[.*no license*");
  await expect(dialog.getByRole("status")).toHaveText("未找到匹配项");
  await expect(dialog.getByRole("button", { name: "下一个匹配项" })).toBeDisabled();
  await find.fill("Copyright");
  await find.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(/^2 \/ /);
  await find.press("Shift+Enter");
  await expect(dialog.getByRole("status")).toHaveText(/^1 \/ /);
  await button(page, "上一个匹配项").click();
  await expect(text.locator("mark")).toBeInViewport();
  await button(page, "下一个匹配项").click();
  await expect(dialog.getByRole("status")).toHaveText(/^1 \/ /);
  await expect.poll(() => text.textContent()).toBe(notices);
  await find.fill("Kubai Icons");
  await shot(page, "licenses-zh");
  await button(page, "关闭对话框").click();
  await button(page, "English").click();
  await button(page, "Dark").click();
  await page.setViewportSize({ width: 760, height: 520 });
  await button(page, "Third-party licenses").click();
  await expect(dialog).toHaveAccessibleName("Third-party licenses");
  await expect.poll(() => text.textContent()).toBe(notices);
  await expect(find).toHaveValue("");
  await text.focus();
  await page.keyboard.press("Control+f");
  await expect(find).toBeFocused();
  await find.fill("libmpdec");
  await expect(text.locator("mark")).toBeInViewport();
  await fits(page);
  expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await shot(page, "licenses-en-dark");
  await button(page, "Close dialog").click();
  await button(page, "GPL-3.0 License").click();
  await expect.poll(() => text.textContent()).toBe(license);
  await fits(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(external).toEqual([]);
});
