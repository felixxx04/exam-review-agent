import { test, expect } from "@playwright/test";

const ok = (data: unknown) => ({
  success: true,
  data,
  error: null,
  meta: null,
});

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = {};

    if (path === "/api/auth/me") {
      data = {
        id: 1,
        username: "smoke_user",
        display_name: "Smoke User",
        role: "user",
        is_disabled: false,
        created_at: "2026-08-04T00:00:00Z",
      };
    } else if (
      path === "/api/auth/login" ||
      path === "/api/auth/register" ||
      path === "/api/auth/refresh"
    ) {
      data = {
        user: {
          id: 1,
          username: "smoke_user",
          display_name: "Smoke User",
          role: "user",
          is_disabled: false,
          created_at: "2026-08-04T00:00:00Z",
        },
        access_expires_at: "2026-08-04T00:15:00Z",
        refresh_expires_at: "2026-09-03T00:00:00Z",
      };
    } else if (path === "/api/conversations/active") {
      data = {
        id: 1,
        title: "新的复习会话",
        summary: null,
        message_count: 0,
        last_message_at: null,
        created_at: "2026-08-03T00:00:00Z",
        updated_at: "2026-08-03T00:00:00Z",
      };
    } else if (path === "/api/conversations/1/messages") {
      data = { conversation_id: 1, messages: [] };
    } else if (path === "/api/conversations") {
      data = { conversations: [], total: 0 };
    } else if (path === "/api/materials") {
      data = { materials: [], total: 0 };
    } else if (path === "/api/review/weak-points") {
      data = { weak_concepts: [], total_questions: 0, accuracy: 0 };
    } else if (path === "/api/review/mistakes") {
      data = {
        mistakes: [],
        total: 0,
        summary: {
          total_count: 0,
          pending_count: 0,
          mastered_count: 0,
          corrected_count: 0,
          needs_requiz_count: 0,
        },
      };
    } else {
      await route.fulfill({
        status: 404,
        json: {
          success: false,
          data: null,
          error: { code: "UNMOCKED_API", message: path },
          meta: null,
        },
      });
      return;
    }

    await route.fulfill({ json: ok(data) });
  });
});

test("page loads with header and mode tabs", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("AI 学习工作台");
  await expect(page.getByRole("tab", { name: /问答/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /测验/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /复习/ })).toBeVisible();
});

test("tab marker follows keyboard navigation, resizing and reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const marker = page.locator(".study-tab-marker");
  const firstLetter = page.locator(".study-title > span > span").first();
  await expect(firstLetter).toHaveCSS("animation-name", "study-enter");
  const aligned = () =>
    marker.evaluate((element) => {
      const selected = element.parentElement!.querySelector(
        '[aria-selected="true"]',
      )!;
      const tab = selected.getBoundingClientRect();
      const mark = element.getBoundingClientRect();
      return (
        Math.abs(tab.left - mark.left) < 1 &&
        Math.abs(tab.width - mark.width) < 1
      );
    });

  await page.getByRole("tab", { name: "诊断" }).press("End");
  await expect(page.getByRole("tab", { name: "问答" })).toBeFocused();
  await expect.poll(aligned).toBe(true);
  await page.getByRole("button", { name: "收起侧栏" }).click();
  await expect(page.locator("#study-sidebar")).toBeHidden();
  await expect.poll(aligned).toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 720 });
  await page.getByRole("tab", { name: "问答" }).press("Home");
  await expect(firstLetter).toHaveCSS("animation-name", "none");
  await expect.poll(aligned).toBe(true);
  await page.getByRole("button", { name: "打开侧栏" }).click();
  await expect(page.locator("#study-sidebar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#study-sidebar")).toBeHidden();
});

test("switching to quiz mode shows quiz empty state", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: /测验/ }).click();
  await expect(
    page.getByRole("heading", { name: "还没有生成练习题" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /去生成诊断卷/ }),
  ).toBeVisible();
});

test("switching to review mode shows dashboard empty state", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: /复习/ }).click();
  await expect(page.getByText("完成测验后会自动生成薄弱点。")).toBeVisible();
});

test("materials upload button exists", async ({ page }) => {
  await page.goto("/");
  await expect(
    page
      .getByLabel("学习资料与会话侧栏")
      .getByRole("button", { name: "上传资料", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "期末复习，从一次诊断开始" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "生成15分钟诊断卷" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "先问课件里的具体问题" }).click();
  await expect(
    page.getByRole("button", { name: "上传资料到当前会话" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "从当前资料开始提问" }),
  ).toBeVisible();
});

test("user can log in and enter the learning workspace", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("用户名").fill("smoke_user");
  await page.getByLabel("密码").fill("Student-pass-123");
  await page.getByRole("button", { name: "登录" }).click();

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("tab", { name: /问答/ })).toBeVisible();
});

test("user can register with an invite and enter the workspace", async ({
  page,
}) => {
  await page.goto("/register");
  await page.getByLabel("用户名").fill("smoke_user");
  await page.getByLabel("显示名称").fill("Smoke User");
  await page.getByLabel("邀请码").fill("smoke-invite-code");
  await page.getByLabel("密码", { exact: true }).fill("Student-pass-123");
  await page.getByLabel("确认密码").fill("Student-pass-123");
  await page.getByRole("button", { name: "创建账号" }).click();

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("tab", { name: /问答/ })).toBeVisible();
});
