"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Clipboard,
  Loader2,
  RefreshCw,
  UserRound,
  Ticket,
  ListTodo,
} from "lucide-react";
import {
  api,
  type AdminInvite,
  type AdminMaterialJob,
  type AdminUser,
  type CreatedAdminInvite,
} from "@/lib/api";

type Tab = "invites" | "users" | "jobs";
const ADMIN_PAGE_SIZE = 50;

function listItems<T>(value: T[] | { items: T[] }): T[] {
  return Array.isArray(value) ? value : value.items;
}

export function AdminPage() {
  const [tab, setTab] = useState<Tab>("invites");
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [jobs, setJobs] = useState<AdminMaterialJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [newInvite, setNewInvite] = useState<CreatedAdminInvite | null>(null);
  const [maxUses, setMaxUses] = useState("1");
  const [invitePage, setInvitePage] = useState({
    total: 0,
    offset: 0,
    limit: ADMIN_PAGE_SIZE,
  });
  const [userPage, setUserPage] = useState({
    total: 0,
    offset: 0,
    limit: ADMIN_PAGE_SIZE,
  });
  const loadRequestRef = useRef(0);

  const load = useCallback(async function load(
    nextInviteOffset = 0,
    nextUserOffset = 0,
  ) {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const [inviteData, userData, jobData] = await Promise.all([
        api.admin.invites({ offset: nextInviteOffset, limit: ADMIN_PAGE_SIZE }),
        api.admin.users({ offset: nextUserOffset, limit: ADMIN_PAGE_SIZE }),
        api.admin.jobs(),
      ]);
      if (requestId !== loadRequestRef.current) return;
      setInvites(listItems(inviteData));
      setUsers(listItems(userData));
      setJobs(listItems(jobData));
      if (!Array.isArray(inviteData))
        setInvitePage({
          total: inviteData.total,
          offset: inviteData.offset,
          limit: inviteData.limit,
        });
      if (!Array.isArray(userData))
        setUserPage({
          total: userData.total,
          offset: userData.offset,
          limit: userData.limit,
        });
    } catch (err) {
      if (requestId !== loadRequestRef.current) return;
      setError(err instanceof Error ? err.message : "管理数据加载失败");
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(0, 0).catch(() => undefined);
  }, [load]);

  async function createInvite(event: React.FormEvent) {
    event.preventDefault();
    setBusy("create-invite");
    try {
      const created = await api.admin.createInvite({
        max_uses: Math.max(1, Number(maxUses) || 1),
      });
      setNewInvite(created);
      await load(0, userPage.offset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "邀请码创建失败");
    } finally {
      setBusy(null);
    }
  }

  async function toggleUser(user: AdminUser) {
    setBusy(`user-${user.id}`);
    try {
      const updated = await api.admin.updateUser(user.id, {
        disabled: !user.is_disabled,
      });
      setUsers((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "用户状态更新失败");
    } finally {
      setBusy(null);
    }
  }

  async function retryJob(job: AdminMaterialJob) {
    setBusy(`retry-${job.public_id}`);
    try {
      const updated = await api.admin.retryJob(job.public_id);
      setJobs((items) =>
        items.map((item) =>
          item.public_id === updated.public_id ? updated : item,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "任务重试失败");
    } finally {
      setBusy(null);
    }
  }

  async function updatePriority(job: AdminMaterialJob, priority: number) {
    setBusy(`priority-${job.public_id}`);
    try {
      const updated = await api.admin.setJobPriority(job.public_id, priority);
      setJobs((items) =>
        items.map((item) =>
          item.public_id === updated.public_id ? updated : item,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "任务优先级更新失败");
    } finally {
      setBusy(null);
    }
  }

  async function copyInvite() {
    if (newInvite && navigator.clipboard)
      await navigator.clipboard.writeText(newInvite.code);
  }

  return (
    <main className="min-h-screen bg-[color:var(--color-bg)] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="eyebrow">ADMIN CONSOLE</p>
            <h1 className="text-3xl font-semibold">管理后台</h1>
            <p className="mt-2 text-sm text-muted">
              邀请码、用户和资料处理任务
            </p>
          </div>
          <button
            type="button"
            className="review-secondary-button inline-flex items-center gap-2 px-3 py-2"
            onClick={() => load(invitePage.offset, userPage.offset)}
            disabled={loading}
            title="刷新管理数据"
          >
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            刷新
          </button>
        </header>
        {error && (
          <div
            role="alert"
            className="mb-5 border-l-4 border-[color:var(--color-error)] bg-[color:var(--color-error-subtle)] p-3 text-sm text-error"
          >
            {error}
          </div>
        )}
        <nav
          className="mb-6 flex gap-2 border-b border-[color:var(--color-border-strong)]"
          aria-label="管理模块"
          role="tablist"
        >
          <TabButton
            id="admin-tab-invites"
            controls="admin-panel-invites"
            active={tab === "invites"}
            onClick={() => setTab("invites")}
          >
            <Ticket size={16} />
            邀请码
          </TabButton>
          <TabButton
            id="admin-tab-users"
            controls="admin-panel-users"
            active={tab === "users"}
            onClick={() => setTab("users")}
          >
            <UserRound size={16} />
            用户
          </TabButton>
          <TabButton
            id="admin-tab-jobs"
            controls="admin-panel-jobs"
            active={tab === "jobs"}
            onClick={() => setTab("jobs")}
          >
            <ListTodo size={16} />
            处理任务
          </TabButton>
        </nav>
        {loading ? (
          <div className="flex items-center gap-2 py-12 text-muted">
            <Loader2 className="animate-spin" size={20} />
            正在加载管理数据
          </div>
        ) : (
          <>
            {tab === "invites" && (
              <InviteSection
                invites={invites}
                newInvite={newInvite}
                maxUses={maxUses}
                setMaxUses={setMaxUses}
                busy={busy}
                onCreate={createInvite}
                onCopy={copyInvite}
                page={invitePage}
                onPageChange={(offset) => load(offset, userPage.offset)}
                onToggle={async (invite) => {
                  setBusy(`invite-${invite.id}`);
                  try {
                    const result = await api.admin.updateInvite(
                      invite.id,
                      !invite.disabled_at,
                    );
                    setInvites((items) =>
                      items.map((item) =>
                        item.id === result.id
                          ? {
                              ...item,
                              disabled_at: result.disabled
                                ? new Date().toISOString()
                                : null,
                            }
                          : item,
                      ),
                    );
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : "邀请码状态更新失败",
                    );
                  } finally {
                    setBusy(null);
                  }
                }}
              />
            )}
            {tab === "users" && (
              <UserSection
                users={users}
                busy={busy}
                onToggle={toggleUser}
                page={userPage}
                onPageChange={(offset) => load(invitePage.offset, offset)}
              />
            )}
            {tab === "jobs" && (
              <JobSection
                jobs={jobs}
                busy={busy}
                onRetry={retryJob}
                onPriority={updatePriority}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}

function TabButton({
  id,
  controls,
  active,
  onClick,
  children,
}: {
  id: string;
  controls: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-controls={controls}
      aria-selected={active}
      onClick={onClick}
      className={`inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm ${active ? "border-[color:var(--color-primary)] text-primary" : "border-transparent text-muted"}`}
    >
      {children}
    </button>
  );
}

function InviteSection({
  invites,
  newInvite,
  maxUses,
  setMaxUses,
  busy,
  onCreate,
  onCopy,
  onToggle,
  page,
  onPageChange,
}: {
  invites: AdminInvite[];
  newInvite: CreatedAdminInvite | null;
  maxUses: string;
  setMaxUses: (value: string) => void;
  busy: string | null;
  onCreate: (event: React.FormEvent) => void;
  onCopy: () => void;
  onToggle: (invite: AdminInvite) => Promise<void>;
  page: { total: number; offset: number; limit: number };
  onPageChange: (offset: number) => void;
}) {
  return (
    <section
      id="admin-panel-invites"
      role="tabpanel"
      aria-labelledby="admin-tab-invites"
      tabIndex={0}
      className="space-y-5"
    >
      <div className="glass-readable rounded-[var(--radius-panel)] p-5">
        <h2 id="invites-heading" className="text-lg font-semibold">
          邀请码管理
        </h2>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={onCreate}
        >
          <label className="grid gap-1 text-sm text-muted">
            最大使用次数
            <input
              type="number"
              min="1"
              max="100"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              className="auth-input-shell w-36 px-3"
            />
          </label>
          <button
            className="review-primary-button inline-flex items-center gap-2 px-4 py-2"
            type="submit"
            disabled={busy === "create-invite"}
          >
            {busy === "create-invite" && (
              <Loader2 className="animate-spin" size={16} />
            )}
            创建邀请码
          </button>
        </form>
        {newInvite && (
          <div className="mt-4 border border-[color:var(--color-success)] bg-[color:var(--color-success-subtle)] p-3">
            <p className="text-sm text-success">新邀请码（仅显示一次）</p>
            <code className="mt-2 block break-all font-semibold">
              {newInvite.code}
            </code>
            <button
              type="button"
              className="review-secondary-button mt-3 inline-flex items-center gap-2 px-3 py-2"
              onClick={onCopy}
            >
              <Clipboard size={15} />
              复制邀请码
            </button>
          </div>
        )}
        <Pagination
          page={page}
          onPageChange={onPageChange}
          label="邀请码分页"
        />
      </div>
      <div className="glass-readable overflow-x-auto rounded-[var(--radius-panel)] p-5">
        <h3 className="mb-3 font-semibold">已有邀请码</h3>
        {invites.length === 0 ? (
          <p className="py-6 text-sm text-muted">暂无邀请码</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">已有邀请码列表</caption>
            <thead>
              <tr className="text-muted">
                <th scope="col" className="p-2">
                  状态
                </th>
                <th scope="col" className="p-2">
                  使用次数
                </th>
                <th scope="col" className="p-2">
                  过期时间
                </th>
                <th scope="col" className="p-2">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {invites.map((invite) => (
                <tr
                  key={invite.id}
                  className="border-t border-[color:var(--color-border-strong)]"
                >
                  <td className="p-2">
                    {invite.disabled_at ? "已禁用" : "有效"}
                  </td>
                  <td className="p-2">
                    {invite.use_count} / {invite.max_uses}
                  </td>
                  <td className="p-2">
                    {new Date(invite.expires_at).toLocaleString()}
                  </td>
                  <td className="p-2">
                    <button
                      type="button"
                      className="review-secondary-button px-3 py-1.5"
                      disabled={busy === `invite-${invite.id}`}
                      onClick={() => onToggle(invite)}
                    >
                      {invite.disabled_at ? "恢复" : "禁用"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function Pagination({
  page,
  onPageChange,
  label,
}: {
  page: { total: number; offset: number; limit: number };
  onPageChange: (offset: number) => void;
  label: string;
}) {
  const start = page.total === 0 ? 0 : page.offset + 1;
  const end = Math.min(page.offset + page.limit, page.total);
  return (
    <nav
      aria-label={label}
      className="mt-4 flex items-center justify-between gap-3 text-sm text-muted"
    >
      <span>
        显示 {start}-{end} / 共 {page.total} 条
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          className="review-secondary-button px-3 py-1.5"
          disabled={page.offset === 0}
          onClick={() => onPageChange(Math.max(0, page.offset - page.limit))}
        >
          上一页
        </button>
        <button
          type="button"
          className="review-secondary-button px-3 py-1.5"
          disabled={end >= page.total}
          onClick={() => onPageChange(page.offset + page.limit)}
        >
          下一页
        </button>
      </div>
    </nav>
  );
}

function UserSection({
  users,
  busy,
  onToggle,
  page,
  onPageChange,
}: {
  users: AdminUser[];
  busy: string | null;
  onToggle: (user: AdminUser) => Promise<void>;
  page: { total: number; offset: number; limit: number };
  onPageChange: (offset: number) => void;
}) {
  return (
    <section
      id="admin-panel-users"
      role="tabpanel"
      aria-labelledby="admin-tab-users"
      tabIndex={0}
      className="glass-readable overflow-x-auto rounded-[var(--radius-panel)] p-5"
    >
      <h2 className="mb-3 text-lg font-semibold">用户管理</h2>
      {users.length === 0 ? (
        <p className="py-6 text-sm text-muted">暂无用户</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">用户管理列表</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="p-2">
                用户
              </th>
              <th scope="col" className="p-2">
                角色
              </th>
              <th scope="col" className="p-2">
                状态
              </th>
              <th scope="col" className="p-2">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr
                key={user.id}
                className="border-t border-[color:var(--color-border-strong)]"
              >
                <td className="p-2">
                  <strong>{user.username}</strong>
                  <span className="ml-2 text-muted">{user.display_name}</span>
                </td>
                <td className="p-2">{user.role}</td>
                <td className="p-2">{user.is_disabled ? "已禁用" : "正常"}</td>
                <td className="p-2">
                  <button
                    type="button"
                    className="review-secondary-button px-3 py-1.5"
                    aria-label={`${user.is_disabled ? "恢复" : "禁用"}用户 ${user.username}`}
                    disabled={busy === `user-${user.id}`}
                    onClick={() => onToggle(user)}
                  >
                    {user.is_disabled ? "恢复" : "禁用"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pagination page={page} onPageChange={onPageChange} label="用户分页" />
    </section>
  );
}

function JobSection({
  jobs,
  busy,
  onRetry,
  onPriority,
}: {
  jobs: AdminMaterialJob[];
  busy: string | null;
  onRetry: (job: AdminMaterialJob) => Promise<void>;
  onPriority: (job: AdminMaterialJob, priority: number) => Promise<void>;
}) {
  return (
    <section
      id="admin-panel-jobs"
      role="tabpanel"
      aria-labelledby="admin-tab-jobs"
      tabIndex={0}
      className="glass-readable overflow-x-auto rounded-[var(--radius-panel)] p-5"
    >
      <h2 className="mb-3 text-lg font-semibold">资料处理任务</h2>
      {jobs.length === 0 ? (
        <p className="py-6 text-sm text-muted">暂无处理任务</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">资料处理任务列表</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="p-2">
                任务
              </th>
              <th scope="col" className="p-2">
                状态
              </th>
              <th scope="col" className="p-2">
                优先级
              </th>
              <th scope="col" className="p-2">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => (
              <tr
                key={job.public_id}
                className="border-t border-[color:var(--color-border-strong)]"
              >
                <td className="p-2 font-mono">{job.public_id}</td>
                <td className="p-2">{job.status}</td>
                <td className="p-2">
                  <input
                    aria-label={`任务 ${job.public_id} 优先级`}
                    className="auth-input-shell w-20 px-2"
                    type="number"
                    defaultValue={job.priority}
                    onBlur={(event) => {
                      const value = Number(event.currentTarget.value);
                      if (Number.isFinite(value) && value !== job.priority)
                        onPriority(job, value);
                    }}
                  />
                </td>
                <td className="p-2">
                  <button
                    type="button"
                    className="review-secondary-button inline-flex items-center gap-2 px-3 py-1.5"
                    aria-label={`重试任务 ${job.public_id}`}
                    disabled={busy === `retry-${job.public_id}`}
                    onClick={() => onRetry(job)}
                  >
                    <RefreshCw size={14} />
                    重试
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
