import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminPage } from "@/components/admin/AdminPage";
import { AdminGate } from "@/components/admin/AdminGate";
import { api } from "@/lib/api";

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

vi.mock("@/lib/api", () => ({
  AUTH_REQUIRED_EVENT: "exam-review:auth-required",
  api: {
    auth: { me: vi.fn() },
    admin: {
      invites: vi.fn(),
      createInvite: vi.fn(),
      updateInvite: vi.fn(),
      users: vi.fn(),
      updateUser: vi.fn(),
      jobs: vi.fn(),
      setJobPriority: vi.fn(),
      retryJob: vi.fn(),
    },
  },
}));

const admin = {
  id: 1,
  username: "admin",
  display_name: "Admin",
  role: "admin" as const,
  is_disabled: false,
  created_at: "2026-01-01T00:00:00Z",
};

beforeEach(() => {
  replace.mockReset();
  vi.mocked(api.auth.me).mockReset();
  vi.mocked(api.admin.invites).mockReset();
  vi.mocked(api.admin.createInvite).mockReset();
  vi.mocked(api.admin.updateInvite).mockReset();
  vi.mocked(api.admin.users).mockReset();
  vi.mocked(api.admin.updateUser).mockReset();
  vi.mocked(api.admin.jobs).mockReset();
  vi.mocked(api.admin.setJobPriority).mockReset();
  vi.mocked(api.admin.retryJob).mockReset();
});

describe("AdminGate", () => {
  it("redirects a regular user away from the admin page", async () => {
    vi.mocked(api.auth.me).mockResolvedValue({ ...admin, role: "user" });
    render(
      <AdminGate>
        <p>secret admin content</p>
      </AdminGate>,
    );

    expect(await screen.findByText("无权访问管理后台")).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith("/");
    expect(screen.queryByText("secret admin content")).not.toBeInTheDocument();
  });
});

describe("AdminPage", () => {
  it("loads empty states and shows a newly created invite code once", async () => {
    vi.mocked(api.admin.invites).mockResolvedValue({
      items: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    vi.mocked(api.admin.users).mockResolvedValue({
      items: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    vi.mocked(api.admin.jobs).mockResolvedValue([]);
    vi.mocked(api.admin.createInvite).mockResolvedValue({
      id: 10,
      code: "invite-secret-code",
      max_uses: 1,
      use_count: 0,
      expires_at: "2027-01-01T00:00:00Z",
      disabled_at: null,
    });
    const user = userEvent.setup();
    render(<AdminPage />);

    expect(await screen.findByText("暂无邀请码")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "创建邀请码" }));
    expect(await screen.findByText("invite-secret-code")).toBeInTheDocument();
    expect(screen.getByText(/仅显示一次/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "复制邀请码" }),
    ).toBeInTheDocument();
  });

  it("disables a user and retries a failed job", async () => {
    vi.mocked(api.admin.invites).mockResolvedValue({
      items: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    vi.mocked(api.admin.users).mockResolvedValue({
      items: [
        {
          id: 2,
          username: "student",
          display_name: "Student",
          role: "user",
          is_disabled: false,
          file_limit: 10,
          storage_limit_bytes: 1024,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      total: 1,
      limit: 100,
      offset: 0,
    });
    vi.mocked(api.admin.jobs).mockResolvedValue([
      {
        public_id: "job-1",
        material_id: 4,
        status: "failed",
        progress_percent: 40,
        current_step: "parse",
        attempt_count: 1,
        max_attempts: 3,
        priority: 0,
        available_at: "2026-01-01T00:00:00Z",
        error_code: "PARSER_ERROR",
        error_message: "failed",
        created_at: "2026-01-01T00:00:00Z",
      },
    ]);
    vi.mocked(api.admin.updateUser).mockResolvedValue({
      id: 2,
      username: "student",
      display_name: "Student",
      role: "user",
      is_disabled: true,
      file_limit: 10,
      storage_limit_bytes: 1024,
      created_at: "2026-01-01T00:00:00Z",
    });
    vi.mocked(api.admin.retryJob).mockResolvedValue({
      public_id: "job-1",
      material_id: 4,
      status: "pending",
      progress_percent: 0,
      current_step: null,
      attempt_count: 2,
      max_attempts: 3,
      priority: 0,
      available_at: "2026-01-01T00:00:00Z",
      error_code: null,
      error_message: null,
      created_at: "2026-01-01T00:00:00Z",
    });
    const user = userEvent.setup();
    render(<AdminPage />);

    await user.click(screen.getByRole("tab", { name: /用户/ }));
    expect(await screen.findByText("student")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "禁用用户 student" }));
    expect(api.admin.updateUser).toHaveBeenCalledWith(2, { disabled: true });
    await user.click(screen.getByRole("tab", { name: /处理任务/ }));
    await user.click(screen.getByRole("button", { name: "重试任务 job-1" }));
    expect(api.admin.retryJob).toHaveBeenCalledWith("job-1");
  });

  it("shows an error when disabling an invite fails", async () => {
    vi.mocked(api.admin.invites).mockResolvedValue({
      items: [
        {
          id: 11,
          max_uses: 1,
          use_count: 0,
          expires_at: "2027-01-01T00:00:00Z",
          disabled_at: null,
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    });
    vi.mocked(api.admin.users).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    vi.mocked(api.admin.jobs).mockResolvedValue([]);
    vi.mocked(api.admin.updateInvite).mockRejectedValue(
      new Error("邀请码更新失败"),
    );
    const user = userEvent.setup();
    render(<AdminPage />);

    await screen.findByText("有效");
    await user.click(screen.getByRole("button", { name: "禁用" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "邀请码更新失败",
    );
  });

  it("loads the next invite page and disables previous at the first page", async () => {
    vi.mocked(api.admin.invites)
      .mockResolvedValueOnce({
        items: [
          {
            id: 1,
            max_uses: 1,
            use_count: 0,
            expires_at: "2027-01-01T00:00:00Z",
            disabled_at: null,
          },
        ],
        total: 51,
        limit: 50,
        offset: 0,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 2,
            max_uses: 1,
            use_count: 0,
            expires_at: "2027-01-01T00:00:00Z",
            disabled_at: null,
          },
        ],
        total: 51,
        limit: 50,
        offset: 50,
      });
    vi.mocked(api.admin.users).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    vi.mocked(api.admin.jobs).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<AdminPage />);

    const previous = await screen.findByRole("button", { name: "上一页" });
    expect(previous).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "下一页" }));

    expect(api.admin.invites).toHaveBeenLastCalledWith({
      offset: 50,
      limit: 50,
    });
    expect(
      await screen.findByText("显示 51-51 / 共 51 条"),
    ).toBeInTheDocument();
  });

  it("loads the next user page from the user management tab", async () => {
    vi.mocked(api.admin.invites).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    vi.mocked(api.admin.users)
      .mockResolvedValueOnce({
        items: [
          {
            id: 2,
            username: "student-1",
            display_name: "Student 1",
            role: "user",
            is_disabled: false,
            file_limit: 10,
            storage_limit_bytes: 1024,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 51,
        limit: 50,
        offset: 0,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 3,
            username: "student-51",
            display_name: "Student 51",
            role: "user",
            is_disabled: false,
            file_limit: 10,
            storage_limit_bytes: 1024,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 51,
        limit: 50,
        offset: 50,
      });
    vi.mocked(api.admin.jobs).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<AdminPage />);

    await user.click(screen.getByRole("tab", { name: /用户/ }));
    expect(await screen.findByText("student-1")).toBeInTheDocument();
    await user.click(
      screen
        .getByRole("navigation", { name: "用户分页" })
        .getElementsByTagName("button")[1],
    );

    expect(api.admin.users).toHaveBeenLastCalledWith({
      offset: 50,
      limit: 50,
    });
    expect(await screen.findByText("student-51")).toBeInTheDocument();
    expect(screen.getByText("显示 51-51 / 共 51 条")).toBeInTheDocument();
  });
});
