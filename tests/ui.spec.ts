import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };
import type { KeyRow, Snapshot, ComponentInfo, Change, Provider, Tool } from "../src/lib/api";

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
  team: "",
  activity: { lastUsed: 0, lastStatus: "", knownCost: 0, priced: 0 },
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
const names = ["search", "sdk", "monitor", "entity", "research", "list"].map((n) => "tavily-" + n);
const component: ComponentInfo = {
  provider: "tavily",
  codex: "C:\\Users\\Example\\.codex",
  local: "tavily_local",
  current: true,
  active: true,
  conflicts: [],
  managed: true,
  custom: false,
  preference: "auto",
  prefOwned: false,
  ruleConflict: false,
  ruleOverride: false,
  review: "c".repeat(64),
  names,
  disabledSkills: [],
  requires: {},
  repairFromGithub: false,
  tools: ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"],
  skillDir: "C:\\Users\\Example\\.codex\\skills",
  owned: true,
  skillConflicts: [],
  modified: false,
  missing: false,
  needsUpdate: false,
  release: "2.4.3",
  bundled: "2.4.3",
  message: "",
  present: names,
  revision: "1".repeat(40),
  repo: "tavily-ai/skills",
  upstream: "",
};
const exaInfo: ComponentInfo = {
  ...component,
  provider: "exa",
  local: "exa_local",
  tools: ["web_search_exa", "web_fetch_exa"],
  names: ["rs-exa-search"],
  requires: { "rs-exa-search": ["web_search_exa", "web_fetch_exa"] },
  present: ["rs-exa-search"],
  repo: "exa-labs/exa-mcp-server",
  revision: "54f2e2d1" + "5".repeat(32),
  release: "54f2e2d1",
  bundled: "54f2e2d1",
  review: "d".repeat(64),
};
const exaSeed: KeyRow[] = ["检索主力", "论文查找", "文档读取", "备用团队"].map((name, i) => ({
  ...seed[i],
  id: "e" + i,
  suffix: ["830D", "26F3", "9FB2", "0D71"][i],
  name,
  team: i === 3 ? "B" : "A",
  calls: [128 - i * 27, 43 - i * 12],
  meter: null,
  activity: {
    lastUsed: seconds - 60 * i * 7,
    lastStatus: "ok",
    knownCost: i === 2 ? 0 : 0.12654,
    priced: i === 2 ? 0 : 6,
  },
}));
async function open(page: Page, keys = seed, info = component, exaKeys = exaSeed, exa = exaInfo) {
  await page.addInitScript(
    ({ keys, info, exaKeys, exa }) => {
      const pools = { tavily: keys, exa: exaKeys };
      const profiles = { tavily: info, exa };
      const pointers: Record<Provider, Partial<Record<Tool, string>>> = { tavily: {}, exa: {} };
      const log: string[] = [];
      const tools: Record<Provider, Tool[]> = {
        tavily: ["search", "extract", "map", "crawl", "research"],
        exa: ["search", "contents"],
      };
      let importing: Provider | undefined;
      function snapshot(provider: Provider): Snapshot {
        const rows = pools[provider];
        const live = rows.filter((k) => k.enabled && !k.until);
        const channels = tools[provider];
        const next = channels.map(
          (tool, i) =>
            live.find((k) => k.id === pointers[provider][tool])?.id ??
            live[[0, 1, 0, 2, 3][i] % live.length]?.id ??
            null,
        );
        return structuredClone({
          provider,
          channels,
          revision: "fixture-" + provider,
          keys: rows,
          next,
          globalUntil: 0,
          globalReason: "",
          statsOnline: true,
          waitUntil: 0,
          cacheWarning: false,
        });
      }
      Object.assign(window, {
        isTauri: true,
        fixtureLog: log,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" } },
          transformCallback: () => 1,
          invoke: async (
            cmd: string,
            payload: {
              change: Change;
              action: string;
              provider: Provider;
              review?: string;
              accept?: boolean;
              revision: string;
            },
          ) => {
            const id = payload?.provider;
            if (cmd === "snapshot") return snapshot(id);
            if (cmd === "profile")
              return {
                data: "C:\\Users\\Example\\AppData\\Local\\io.github.sraconni.research-switch\\data",
                isolated: false,
              };
            if (cmd === "component") {
              const item = profiles[id],
                action = payload.action;
              if (action === "inspect") return structuredClone(item);
              if (action === "check")
                return { ...item, upstream: "a".repeat(40), message: "upstream-changed" };
              if (action === "test") return { ...item, message: id === "exa" ? "2/2" : "5/5" };
              if (item.review !== payload.review) throw "接入信息已变化，请刷新后重新确认。";
              log.push(id + ":" + action);
              let message = "";
              if (action === "upgrade") {
                item.upgrade = "";
                message = "upgraded";
              } else if (action.startsWith("preference-")) {
                const on = action === "preference-on";
                for (const profile of Object.values(profiles)) {
                  profile.preference = on ? id : "auto";
                  profile.prefOwned = on;
                }
                message = "preference-updated";
              } else if (action === "install" || action === "uninstall") {
                item.current = item.active = item.managed = action === "install";
                message = item.current ? "mcp-installed" : "mcp-removed";
              } else if (["remove-skills", "offline", "github", "update-skills"].includes(action)) {
                item.owned = action !== "remove-skills";
                item.present = item.owned ? item.names : [];
                item.needsUpdate = item.missing = false;
                message = item.owned ? "skills-installed" : "skills-removed";
              } else throw "未知组件操作。";
              return { ...item, message };
            }
            if (
              ["change_key", "check_key", "choose_import"].includes(cmd) &&
              payload.revision !== "fixture-" + id
            )
              throw "请先刷新接入信息。";
            if (cmd === "change_key") {
              const c = payload.change;
              const rows = pools[id];
              log.push(id + ":" + c.kind);
              if (c.kind === "add")
                rows.push({
                  id: "a" + rows.length,
                  name: c.name,
                  suffix: c.token.slice(-4),
                  enabled: c.enabled,
                  team: c.team,
                  until: 0,
                  reason: "",
                  meter: null,
                  calls: tools[id].map(() => 0),
                  activity: { lastUsed: 0, lastStatus: "", knownCost: 0, priced: 0 },
                });
              else if (c.kind === "delete") pools[id] = rows.filter((k) => k.id !== c.id);
              else if (c.kind === "setNext") pointers[id][c.channel] = c.id;
              else if (c.kind === "move")
                rows.splice(
                  c.position,
                  0,
                  ...rows.splice(
                    rows.findIndex((k) => k.id === c.id),
                    1,
                  ),
                );
              else {
                const key = rows.find((k) => k.id === c.id)!;
                key.enabled = c.enabled;
                if (c.kind === "edit") {
                  key.name = c.name;
                  key.team = c.team;
                }
              }
              return snapshot(id);
            }
            if (cmd === "check_key") {
              if (id !== "tavily") throw "Exa 仅显示本机调用记录。";
              await new Promise((r) => setTimeout(r, 240));
              return { snapshot: snapshot(id), completed: true };
            }
            if (cmd === "choose_import") {
              importing = id;
              return { receipt: "preview", count: 4, skipped: 1 };
            }
            if (cmd === "finish_import") {
              if (importing && payload.accept) {
                log.push(importing + ":import");
                return snapshot(importing);
              }
              return null;
            }
            if (cmd === "stop_check") return;
            if (cmd === "plugin:window|is_maximized") return false;
            if (cmd.startsWith("plugin:")) return 1;
            throw new Error("Unexpected IPC action: " + cmd);
          },
        },
      });
    },
    { keys, info, exaKeys, exa },
  );
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "密钥池" })).toBeVisible();
  // The rail hides secondary markers at small widths, but the profile must have loaded.
  if (info.active || info.custom || info.conflicts.length)
    await expect(page.locator(".nav-item .status-dot")).toHaveCount(1);
  if ((info.active || info.custom || info.conflicts.length) && (page.viewportSize()?.width ?? 0) >= 900) {
    await expect(page.locator(".nav-item .status-dot")).toBeVisible();
  }
}
async function chooseProvider(page: Page, name: "Tavily" | "Exa") {
  const trigger = page.locator(".workspace-trigger");
  await trigger.click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(trigger).toContainText(name);
}

async function chooseTool(page: Page, label: string, id: string) {
  await page.locator(".tool-choice").click();
  const entry = page.getByRole("menuitemradio").filter({ hasText: id });
  await expect(entry).toContainText(label);
  await entry.click();
  await expect(page.locator(".tool-choice")).toContainText(label);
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
              ".shell,.workspace,.workspace-trigger,.tool-choice,.provider-connection,.pool-inner,.detail-pane,.detail-scroll,.list-scroll,.secondary-page,.key-table, .header-actions, .usage-heading, .toolbar, .dialog-content, .setting-row, .inventory, .detail-actions, .summary, .summary > div, .page-header, .nav-item, .key-table td:nth-child(4), .key-table th:nth-child(4), .stat-table th, .detail-name, .feature-line, .action-row, .tool-calls, .license-row, .channel-bar",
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
    const icons = await page
      .locator(".inventory .avatar svg")
      .evaluateAll((all) => all.map((s) => s.getAttribute("class")));
    expect(new Set(icons).size).toBe(count);
    await expect(page.locator(".inventory .flag, .manual-setup, .setup pre, .setup .footnote")).toHaveCount(
      0,
    );
    await expect(page.locator(".setup")).not.toContainText("CC Switch");
    if (label === "MCP 服务")
      await expect(page.locator(".inventory strong")).toHaveText([
        "搜索",
        "提取",
        "站点地图",
        "抓取",
        "研究",
      ]);
    for (const action of await page.locator(".action-row button:has(svg)").all()) {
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

test("partial skills can be repaired, and removal requires confirmation", async ({ page }) => {
  await open(page, seed, {
    ...component,
    missing: true,
    needsUpdate: true,
    present: component.present.filter((name) => name !== "tavily-list"),
  });
  await button(page, "Skills").click();
  await expect(page.locator(".inventory").filter({ hasText: "tavily-list" })).toContainText("缺失");
  await expect(page.locator(".inventory .green.flag")).toHaveCount(5);
  await button(page, "更多操作").press("Enter");
  await page.getByRole("menuitem", { name: "移除 Skills" }).press("Enter");
  await expect(page.getByRole("dialog")).toContainText("保留密钥");
  await button(page, "取消").click();
  await expect(button(page, "更多操作")).toBeFocused();
  await button(page, "修复或更新").click();
  await page.getByRole("dialog").getByRole("button", { name: "修复或更新" }).click();
  await expect(page.locator(".feature-name .flag")).toHaveText("已安装 6 / 6");
  await expect(page.locator(".inventory .flag")).toHaveCount(0);
  await removeSetup(page, "移除 Skills");
  await button(page, "确认移除").click();
  await expect(button(page, "离线安装")).toBeVisible();
  await button(page, "离线安装").click();
  await button(page, "确认安装").click();
  await expect(page.locator(".feature-name .flag")).toHaveText("已安装 6 / 6");
  await expect(page.locator(".inventory .flag")).toHaveCount(0);
});

test("action menus tolerate WebView2's momentary blur but dismiss on window switches", async ({ page }) => {
  await open(page);
  const more = button(page, "日常搜索 的更多操作");
  const remove = page.getByRole("menuitem", { name: "删除密钥" });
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
  await expect(button(page, "确认删除")).toBeVisible();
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
  await page.getByRole("combobox", { name: "筛选状态" }).click();
  await page.getByRole("option", { name: "冷却中" }).click();
  await expect(page.locator(".key-table tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "筛选状态" }).click();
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
  await expect(page.getByRole("button", { name: "安装并启用" })).toHaveCount(0);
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
  await expect(page.getByRole("switch")).toHaveCount(0);
  await button(page, "测试内置服务").click();
  await expect(page.getByText(/已识别 5\/5/)).toBeVisible();
  await removeSetup(page, "移除连接");
  await expect(page.getByRole("dialog")).toContainText("保留密钥");
  await button(page, "取消").click();
  await button(page, "Skills").click();
  await button(page, "检查更新").click();
  await expect(page.getByText(/新提交 aaaaaaaa/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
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
  await page.locator(".next-text").hover();
  const preview = page.getByRole("tooltip").filter({ hasText: "轮询顺序" });
  await expect(preview).toContainText("…");
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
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
  const help = page.getByRole("dialog");
  await expect(help).toContainText("AI 智能体");
  await expect(help).toContainText("重启客户端");
  await expect(help).not.toContainText(/Codex|\.dpapi|\.sqlite3/i);
  await expect(help.getByRole("listitem")).toHaveCount(3);
  await fits(page);
  await shot(page, "help-zh");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("external connections, managed rules and manual skills are protected", async ({ page }) => {
  await open(page, seed, {
    ...component,
    custom: true,
    managed: false,
    current: false,
    conflicts: ["plugin", "mcp"],
    owned: false,
    present: [],
    skillConflicts: ["tavily-list"],
    ruleConflict: true,
    preference: "external",
  });
  await button(page, "MCP 服务").click();
  await expect(page.locator("main")).toContainText("保留原配置");
  await expect(page.locator("main")).toContainText("插件或应用");
  await expect(button(page, "安装并启用")).toHaveCount(0);
  await button(page, "更多操作").click();
  await expect(page.getByRole("menuitem", { name: "移除连接" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("summary, pre")).toHaveCount(0);
  await button(page, "Skills").click();
  await expect(page.locator("main")).toContainText("同名 Skills");
  await expect(button(page, "离线安装")).toHaveCount(0);
  await button(page, "客户端").click();
  await expect(page.locator(".preference-card")).toContainText("保留原 AGENTS.md");
  await expect(page.getByRole("button", { name: /优先使用/ })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).fixtureLog)).toEqual([]);
});

test("Codex keeps scope and dependencies available on demand", async ({ page }) => {
  await open(page, seed, {
    ...component,
    ruleOverride: true,
    ruleConflict: true,
    disabledSkills: ["tavily-list"],
  });
  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("button", { name: /Codex/ })).toHaveCount(0);
  await button(page, "收起侧栏").click();
  await button(page, "客户端").click();
  await expect(nav.locator('[aria-current="page"]')).toHaveAccessibleName("客户端");
  await expect(page.locator(".clients h1")).toHaveText("客户端");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Codex");
  await page.locator(".client-heading [tabindex]").hover();
  await expect(page.getByRole("tooltip")).toContainText("未检查项目级设置");
  await expect(page.locator(".preference-card")).toContainText("AGENTS.override.md");
  await expect(page.getByRole("button", { name: /优先使用/ })).toHaveCount(0);
  await button(page, "Tavily · Skills").click();
  await expect(page.locator(".inventory").filter({ hasText: "tavily-list" })).toContainText("已停用");
  await expect(page.getByText("已在客户端中停用 tavily-list")).toBeVisible();
  await expect(page.locator(".inventory-list")).not.toContainText("tavily_search");
  await page.locator(".inventory").filter({ hasText: "tavily-sdk" }).hover();
  await expect(page.locator(".skill-row[tabindex]")).toHaveCount(0);
  await button(page, "MCP 服务").click();
  await expect(button(page, "查看客户端")).toHaveText("客户端");
  await button(page, "查看客户端").click();
  await button(page, "Exa · Skills").click();
  await page.locator(".inventory").hover();
  await expect(page.getByRole("tooltip")).toContainText("web_search_exa · web_fetch_exa");
  await fits(page);
  expect(await logOf(page)).toEqual([]);
});

test("Claude Code is a read-only preview with no Codex actions or profile data", async ({ page }) => {
  await open(page, englishKeys);
  await button(page, "客户端").click();
  await expect(page.locator(".clients")).not.toContainText("CC Switch");
  await expect(page.locator(".clients")).not.toContainText(".codex");
  await expect(button(page, "沿用 Codex 设置")).toHaveAttribute("aria-pressed", "true");
  await shot(page, "clients");
  const claude = page.getByRole("tab", { name: "Claude Code" });
  await claude.click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("开发中…");
  await expect(panel).not.toContainText(/Codex|Skills|MCP|research_switch|AGENTS|\.codex/);
  await expect(panel.getByRole("button")).toHaveCount(2);
  for (const item of await panel.getByRole("button").all()) {
    await expect(item).toBeDisabled();
    await expect(item).toHaveText("调试");
  }
  await shot(page, "claude");
  await page.setViewportSize({ width: 640, height: 420 });
  await fits(page);
  await claude.press("ArrowLeft");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Codex");
  await expect(button(page, "优先使用 Tavily")).toBeEnabled();
  await fits(page);
  await switchToEnglish(page);
  await button(page, "Clients").click();
  await claude.click();
  await expect(panel).toContainText("In development…");
  await expect(panel.getByRole("button", { name: "Debug" })).toHaveCount(2);
  await englishOnly(page);
  await fits(page);
  expect(await logOf(page)).toEqual([]);
});

test("only our unchanged copies can be removed when a duplicate appears", async ({ page }) => {
  await open(page, seed, { ...component, skillConflicts: ["tavily-list"], needsUpdate: true });
  await button(page, "Skills").click();
  await expect(button(page, "修复或更新")).toHaveCount(0);
  await removeSetup(page, "移除 Skills");
  await button(page, "确认移除").click();
  await expect(page.locator(".inventory").filter({ hasText: "tavily-list" })).toContainText("外部管理");
  await expect(button(page, "离线安装")).toHaveCount(0);
  expect(await logOf(page)).toEqual(["tavily:remove-skills"]);
});

test("only skills that require local tools depend on an active connection", async ({ page }) => {
  await open(page, seed, { ...component, current: false, active: false }, exaSeed, {
    ...exaInfo,
    tools: ["web_search_exa"],
  });
  await button(page, "Skills").click();
  await expect(page.getByText("已安装 6 / 6")).toBeVisible();
  await expect(page.locator(".inventory .flag")).toHaveCount(0);
  await expect(button(page, "管理 MCP")).toHaveCount(0);
  await chooseProvider(page, "Exa");
  await expect(page.locator(".inventory").filter({ hasText: "rs-exa-search" })).toContainText("待接入 MCP");
  await expect(page.locator(".inventory .flag")).toHaveCount(1);
  await expect(button(page, "管理 MCP")).toBeVisible();
  await button(page, "MCP 服务").click();
  await removeSetup(page, "移除连接");
  await expect(page.getByRole("dialog")).toContainText("Skills 依赖此连接");
  await button(page, "取消").click();
  expect(await logOf(page)).toEqual([]);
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
async function removeSetup(page: Page, name: string) {
  await button(page, name === "Remove connection" ? "More actions" : "更多操作").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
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
    ["Clients", "codex-en"],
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
  await expect(page.locator(".detail-pane")).toContainText("Next key for search");
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await fits(page);
    await expect(button(page, "Check key")).toBeInViewport();
    await englishOnly(page);
    if (width === 1100 || width === 760 || width === 640) await shot(page, "detail-en-" + width);
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+f");
  await page.getByRole("combobox", { name: "Filter by status" }).click();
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
  await expect(page.getByRole("dialog")).toContainText("The key remains valid");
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
  await expect(button(page, "View Clients")).toHaveText("Clients");
  await button(page, "Test local server").click();
  await expect(page.getByText(/5\/5 tools found/)).toBeVisible();
  await removeSetup(page, "Remove connection");
  await expect(page.getByRole("dialog")).toContainText("will remain");
  await expect(page.getByRole("dialog")).toContainText("from Codex");
  await expect(page.getByRole("dialog")).toContainText("Restart your client after removal.");
  await englishOnly(page);
  await button(page, "Cancel").click();
  await button(page, "Skills").click();
  await button(page, "Check for updates").click();
  await expect(page.getByText(/New upstream revision aaaaaaaa/)).toBeVisible();
  await englishOnly(page);
  await button(page, "Help").first().click();
  await expect(page.getByRole("dialog")).toContainText("AI agents");
  await expect(page.getByRole("dialog")).toContainText("Restart your client");
  await expect(page.getByRole("dialog")).not.toContainText(/Codex|\.dpapi|\.sqlite3/i);
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(3);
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
    if (!localStorage.getItem("research-switch-appearance"))
      localStorage.setItem(
        "research-switch-appearance",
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

test("stale Codex previews are rejected without retrying mutations", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 420 });
  await open(page, englishKeys, {
    ...component,
    current: false,
    active: false,
    managed: false,
    present: [],
    owned: false,
  });
  await switchToEnglish(page);
  await button(page, "MCP server").click();
  await button(page, "Install and enable").click();
  await expect(page.getByRole("dialog")).toContainText("config.toml");
  await fits(page);
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prev = bridge.invoke;
    bridge.invoke = (cmd: string, args: { action: string }) => {
      if (cmd === "component" && args.action === "install") {
        (window as any).fixtureLog.push("stale");
        throw "接入信息已变化，请刷新后重新确认。";
      }
      return prev(cmd, args);
    };
  });
  await button(page, "Install").click();
  await expect(page.getByRole("alert")).toContainText("Connection details changed");
  await expect(button(page, "Install and enable")).toBeEnabled();
  await englishOnly(page);
  expect(await page.evaluate(() => (window as any).fixtureLog)).toEqual(["stale"]);
});

test("Settings keeps paths selectable, explains encryption and links to Clients", async ({ page }) => {
  await open(page);
  await button(page, "设置").click();
  const appearance = page.getByRole("region", { name: "外观" });
  await expect(appearance.locator("p")).toHaveCount(0);
  await expect(appearance.getByRole("group", { name: "界面语言" })).toBeVisible();
  await expect(appearance.getByRole("group", { name: "窗口主题" })).toBeVisible();
  const local = page.getByRole("region", { name: "本机数据" });
  const paths = local.locator(".selectable");
  await expect(paths).toHaveText([
    "C:\\Users\\Example\\AppData\\Local\\io.github.sraconni.research-switch\\data",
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
  await page.locator(".settings").getByRole("button", { name: "View Clients", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Clients");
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
    "https://github.com/Sraconni/research-switch",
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
  await expect(credits.getByText("Research Switch")).toHaveCount(0);
  await expect(about.locator("strong")).toHaveText("Research Switch");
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

const grouped = seed.slice(0, 5).map((row, i) => ({
  ...row,
  enabled: i < 4,
  reason: "",
  until: 0,
  calls: [
    [167, 21, 8, 6, 3],
    [128, 54, 6, 4, 3],
    [241, 57, 24, 8, 6],
    [72, 25, 12, 0, 0],
    [135, 31, 2, 1, 1],
  ][i],
}));

async function logOf(page: Page) {
  return page.evaluate(() => (window as any).fixtureLog as string[]);
}

test("provider selector keeps the current page and tool per service with offline icons", async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 760 });
  const external: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== "127.0.0.1")
      external.push(request.url());
  });
  await open(page, grouped);
  const trigger = page.locator(".workspace-trigger");
  await expect(trigger).toHaveAccessibleName("服务商 · Tavily");
  await expect(page.locator(".summary")).toContainText("4 / 5");
  await expect(page.locator(".next-text")).toHaveText("日常搜索");
  await expect(page.getByLabel("搜索名称或尾号")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "筛选状态" })).toBeVisible();
  await expect(button(page, "检测全部")).toBeVisible();
  await shot(page, "tavily");
  await trigger.click();
  const marks = page.locator(".workspace-options .provider-mark img:visible");
  await expect(marks).toHaveCount(2);
  const images = () => marks.evaluateAll((nodes) => nodes.map((el) => (el as HTMLImageElement).src));
  const light = await images();
  expect(light.every((s) => s.startsWith("data:image/svg+xml"))).toBe(true);
  await expect
    .poll(() => marks.evaluateAll((items) => items.map((el) => (el as HTMLImageElement).naturalWidth)))
    .toEqual([55, 214]);
  await expect(page.locator(".workspace-options").getByRole("option", { selected: true })).toHaveText(
    "Tavily",
  );
  const list = page.locator(".workspace-options");
  const box = await trigger.boundingBox();
  const popup = await list.boundingBox();
  expect(popup!.x).toBeCloseTo(box!.x, 0);
  expect(popup!.width).toBeCloseTo(box!.width, 0);
  expect(popup!.y).toBeCloseTo(box!.y + box!.height - 1, 0);
  expect((await trigger.locator("strong").boundingBox())!.x).toBeCloseTo(
    (await list.locator(".provider-name").first().boundingBox())!.x,
    0,
  );
  expect((await trigger.locator(".provider-mark").boundingBox())!.x).toBeCloseTo(
    (await list.locator(".provider-mark").first().boundingBox())!.x,
    0,
  );
  await expect(list.getByRole("combobox")).toHaveCount(0);
  await shot(page, "provider-menu");
  await page.keyboard.press("ArrowDown");
  await expect(list.locator("[data-current]")).toHaveText("Exa");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await chooseTool(page, "提取", "tavily_extract");
  await expect(page.locator(".next-text")).toHaveText("文档检索");
  await button(page, "调用统计").click();
  await chooseProvider(page, "Exa");
  await expect(page.locator("h1")).toHaveText("调用统计");
  await expect(page.locator(".tool-usage tbody tr")).toHaveCount(2);
  await button(page, "密钥池").click();
  await expect(page.locator(".tool-choice")).toContainText("搜索");
  await expect(page.locator(".key-table")).not.toContainText("日常搜索");
  await expect(page.locator(".key-table")).toContainText("最近调用");
  await expect(button(page, "检测全部")).toHaveCount(0);
  await shot(page, "exa");
  await chooseTool(page, "网页读取", "web_fetch_exa");
  await expect(page.locator(".next-text")).toHaveText("论文查找");
  await chooseProvider(page, "Tavily");
  await expect(page.locator("h1")).toHaveText("密钥池");
  await expect(page.locator(".tool-choice")).toContainText("提取");
  await chooseProvider(page, "Exa");
  await expect(page.locator(".tool-choice")).toContainText("网页读取");
  await button(page, "设置").click();
  await button(page, "深色").click();
  await button(page, "密钥池").click();
  await trigger.click();
  await expect(marks).toHaveCount(2);
  const dark = await images();
  expect(dark.every((s, i) => s !== light[i])).toBe(true);
  await page.keyboard.press("Escape");
  await shot(page, "exa-dark");
  await button(page, "收起侧栏").click();
  await expect(trigger.locator("img:visible")).toHaveCount(1);
  await chooseProvider(page, "Tavily");
  await fits(page);
  await shot(page, "tavily-rail");
  await button(page, "展开侧栏").click();
  await button(page, "客户端").click();
  await expect(page.locator(".provider-connection")).toHaveCount(2);
  await expect(page.locator(".clients h1")).toHaveText("客户端");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Codex");
  await shot(page, "clients-dark");
  await page.getByRole("tab", { name: "Claude Code" }).click();
  await expect(page.getByText("开发中…")).toBeVisible();
  await shot(page, "claude-dark");
  expect(await logOf(page)).toEqual([]);
  expect(external).toEqual([]);
});

test("move, set next, cooldown and disabled key controls are scoped", async ({ page }) => {
  await open(page);
  const more = (name: string) => button(page, name + " 的更多操作");
  await more("文档检索").click();
  await page.getByRole("menuitem", { name: "下次搜索使用此密钥" }).click();
  await expect(page.locator(".next-text")).toHaveText("文档检索");
  await more("项目研究").click();
  await page.getByRole("menuitem", { name: "上移一位" }).click();
  await expect(page.locator(".key-button").nth(1)).toContainText("项目研究");
  await expect(page.locator(".next-text")).toHaveText("文档检索");
  for (const name of ["团队备用", "临时测试"]) {
    await more(name).click();
    await expect(page.getByRole("menuitem", { name: "下次搜索使用此密钥" })).toBeDisabled();
    await page.keyboard.press("Escape");
  }
  await chooseProvider(page, "Exa");
  await expect(page.locator(".next-text")).toHaveText("检索主力");
  await more("备用团队").click();
  await expect(page.getByRole("menuitem", { name: "检测密钥" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "下次搜索使用此密钥" }).click();
  await expect(page.locator(".next-text")).toHaveText("备用团队");
  await chooseTool(page, "网页读取", "web_fetch_exa");
  await expect(page.locator(".next-text")).toHaveText("论文查找");
  expect(await logOf(page)).toEqual(["tavily:setNext", "tavily:move", "exa:setNext"]);
});

test("Exa accepts independent keys and teams, reports only known costs and has two channels", async ({
  page,
}) => {
  await open(page);
  await chooseProvider(page, "Exa");
  await button(page, "添加密钥").click();
  await page.getByLabel("密钥名称").fill("隔离分组");
  await page.getByLabel("API Key", { exact: true }).fill("tvly-wrong-provider-token");
  await button(page, "保存密钥").click();
  await expect(page.getByRole("alert")).toContainText("Exa API Key");
  await page.getByLabel("API Key", { exact: true }).fill("sample-only-exa-key-AA01");
  await page.getByRole("textbox", { name: /团队分组/ }).fill("研究组");
  await button(page, "保存密钥").click();
  await expect(page.locator(".key-table")).toContainText("AA01");
  await expect(page.locator(".key-table tbody tr").filter({ hasText: "AA01" })).toContainText("尚未调用");
  await expect(page.locator(".key-table tbody tr").filter({ hasText: "AA01" })).not.toContainText("未检测");
  await expect(page.locator("body")).not.toContainText("sample-only-exa-key");
  await button(page, "隔离分组，尾号 AA01").click();
  await expect(page.locator(".exa-usage")).toContainText("研究组");
  await expect(page.locator(".exa-usage")).toContainText("—");
  await expect(page.locator(".channel-bar")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await button(page, "调用统计").click();
  await expect(page.locator(".tool-usage tbody tr")).toHaveCount(2);
  await expect(page.locator(".stat-price")).toContainText("0.37962");
  await expect(page.locator(".cost-hint")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "已添加密钥" })).toHaveCount(0);
  await shot(page, "exa-stats");
  await page.locator(".stat-price").hover();
  await expect(page.getByRole("tooltip")).toContainText("共 450 次调用，其中 18 次返回费用");
  await chooseProvider(page, "Tavily");
  await expect(page.locator(".tool-usage tbody tr")).toHaveCount(5);
  await button(page, "密钥池").click();
  await expect(page.locator(".key-table")).not.toContainText("隔离分组");
  expect(await logOf(page)).toEqual(["exa:add"]);
});

test("intact Tavily skills stay installed without a conversion or update prompt", async ({ page }) => {
  await open(page);
  await button(page, "Skills").click();
  await expect(page.getByText("已安装 6 / 6")).toBeVisible();
  await expect(page.getByText("可更新")).toHaveCount(0);
  await expect(button(page, "切换至 MCP 版")).toHaveCount(0);
  await expect(button(page, "修复或更新")).toHaveCount(0);
  await expect(button(page, "检查更新")).toBeVisible();
  await shot(page, "tavily-official");
  expect(await logOf(page)).toEqual([]);
});

test("help stays short and client-neutral in both languages at the minimum desktop size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 520 });
  await open(page);
  for (const english of [false, true]) {
    if (english) await switchToEnglish(page);
    await button(page, english ? "Help" : "使用帮助")
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(/Codex|Claude Code|\.dpapi|\.sqlite3/i);
    await expect(dialog.getByRole("listitem")).toHaveCount(3);
    await expect(dialog.getByRole("term")).toHaveCount(0);
    await expect(dialog.locator("kbd")).toHaveText(["Ctrl F", "F5", "Esc"]);
    await expect(dialog.getByText(english ? "Got it" : "知道了")).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((d) => d.scrollHeight <= d.clientHeight + 1)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("new Tavily installs offer the original skills before MCP setup", async ({ page }) => {
  await open(page, seed, {
    ...component,
    current: false,
    active: false,
    managed: false,
    owned: false,
    present: [],
    release: "",
  });
  await button(page, "Skills").click();
  for (const source of ["从 GitHub 安装", "离线安装"]) {
    await button(page, source).click();
    await expect(page.getByRole("dialog")).toContainText("6 项官方 Skills 和参考文档");
    await expect(page.getByRole("dialog")).not.toContainText("适配");
    await button(page, "取消").click();
  }
  expect(await logOf(page)).toEqual([]);
  await button(page, "离线安装").click();
  await button(page, "确认安装").click();
  await expect(page.getByText("已安装 6 / 6")).toBeVisible();
  expect(await logOf(page)).toEqual(["tavily:offline"]);
});

test("old Tavily data needs consent and can be migrated later in Settings", async ({ page }) => {
  await open(page, [], { ...component, upgrade: "available" });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("迁移旧版 Tavily 数据");
  await button(page, "取消").click();
  expect(await logOf(page)).toEqual([]);
  await page.reload();
  await button(page, "设置").click();
  await expect(dialog).toHaveCount(0);
  await button(page, "迁移数据").click();
  await dialog.getByRole("button", { name: "迁移数据" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Tavily 数据已迁移")).toBeVisible();
  await expect(button(page, "迁移数据")).toHaveCount(0);
  expect(await logOf(page)).toEqual(["tavily:upgrade"]);
});

test("no automatic merging when Tavily already has data", async ({ page }) => {
  await open(page, seed, { ...component, upgrade: "conflict" });
  await button(page, "设置").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("已有 Tavily 数据，未合并")).toBeVisible();
  await expect(button(page, "迁移数据")).toHaveCount(0);
  expect(await logOf(page)).toEqual([]);
});

test("Codex preference and MCP require separate, confirmed actions", async ({ page }) => {
  await open(page, grouped, component, exaSeed, {
    ...exaInfo,
    current: false,
    active: false,
    managed: false,
    owned: false,
    present: [],
  });
  await button(page, "客户端").click();
  await expect(button(page, "优先使用 Exa")).toBeDisabled();
  await button(page, "Exa · MCP 服务").click();
  await button(page, "测试内置服务").click();
  await expect(page.getByText(/已识别 2\/2/)).toBeVisible();
  await button(page, "安装并启用").click();
  await expect(page.getByRole("dialog")).toContainText("exa_local");
  await expect(page.getByRole("dialog")).toContainText("Codex 配置");
  await expect(page.getByRole("dialog")).not.toContainText("AGENTS.md");
  await button(page, "取消").click();
  expect(await logOf(page)).toEqual([]);
  await button(page, "安装并启用").click();
  await button(page, "确认安装").click();
  await expect(page.getByText(/已写入连接.*请重启客户端/)).toBeVisible();
  await button(page, "更多操作").click();
  await expect(page.getByRole("menuitem", { name: "移除连接" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("nav").getByRole("button", { name: "客户端" }).click();
  await button(page, "优先使用 Exa").click();
  await expect(page.getByRole("dialog")).toContainText("AGENTS.md");
  await button(page, "写入偏好").click();
  await expect(page.getByText("搜索偏好已更新，将在新会话中生效。")).toBeVisible();
  await expect(page.locator('.preference-card [aria-pressed="true"]')).toHaveText("Exa");
  await chooseProvider(page, "Tavily");
  await button(page, "客户端").click();
  await expect(button(page, "优先使用 Exa")).toHaveAttribute("aria-pressed", "true");
  await button(page, "优先使用 Tavily").click();
  await button(page, "写入偏好").click();
  await expect(page.locator('.preference-card [aria-pressed="true"]')).toHaveText("Tavily");
  await button(page, "移除偏好").click();
  await page.getByRole("dialog").getByRole("button", { name: "移除偏好" }).click();
  await expect(page.locator('.preference-card [aria-pressed="true"]')).toHaveText("沿用 Codex 设置");
  expect(await logOf(page)).toEqual([
    "exa:install",
    "exa:preference-on",
    "tavily:preference-on",
    "tavily:preference-off",
  ]);
});

test("a late response from one vault cannot occupy the other provider's view", async ({ page }) => {
  await open(page, grouped);
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const prior = bridge.invoke;
    bridge.invoke = async (cmd: string, args: { provider: string }) => {
      if (cmd === "snapshot" && args.provider === "exa")
        await new Promise<void>((r) => {
          (window as any).unblockExa = r;
        });
      return prior(cmd, args);
    };
  });
  await chooseProvider(page, "Exa");
  await expect(page.locator("main")).toContainText("正在打开密钥库");
  await chooseProvider(page, "Tavily");
  await expect(page.locator(".key-table")).toContainText("日常搜索");
  await page.evaluate(() => (window as any).unblockExa());
  await expect(page.locator(".tool-choice")).toContainText("搜索");
  await expect(page.locator(".key-table")).not.toContainText("检索主力");
});

test("the compact provider menu switches MCP and Skills in place without changing settings", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 520 });
  await open(page);
  for (const title of ["MCP 服务", "Skills"]) {
    await button(page, title).click();
    for (const target of ["Exa", "Tavily"] as const) {
      await chooseProvider(page, target);
      await expect(page.locator("h1")).toHaveText(title);
      await expect(page.locator(".inventory-list").last()).toContainText(
        target === "Exa"
          ? title === "Skills"
            ? "rs-exa-search"
            : "web_search_exa"
          : title === "Skills"
            ? "tavily-search"
            : "tavily_search",
      );
      await fits(page);
    }
  }
  expect(await logOf(page)).toEqual([]);
});

test("English screenshots for the quick start are generated from synthetic profiles", async ({ page }) => {
  const keys = grouped.map((row, i) => ({ ...row, name: englishKeys[i].name }));
  const exa = exaSeed.map((row, i) => ({
    ...row,
    name: ["Web search", "Papers", "Documentation", "Backup"][i],
  }));
  await page.setViewportSize({ width: 1050, height: 600 });
  await open(page, keys, component, exa);
  await switchToEnglish(page);
  await button(page, "Key pool").click();
  await englishOnly(page);
  await fits(page);
  await shot(page, "key-pool");
  await button(page, "Clients").click();
  await page.setViewportSize({ width: 1050, height: 520 });
  await englishOnly(page);
  await fits(page);
  await shot(page, "mcp-and-skills");
  await page.setViewportSize({ width: 1050, height: 600 });
  await button(page, "Settings").click();
  await button(page, "Dark").click();
  await chooseProvider(page, "Exa");
  await button(page, "Usage").click();
  await expect(page.locator(".tool-usage tbody tr")).toHaveCount(2);
  await englishOnly(page);
  await fits(page);
  await shot(page, "usage-dark");
  expect(await logOf(page)).toEqual([]);
});
