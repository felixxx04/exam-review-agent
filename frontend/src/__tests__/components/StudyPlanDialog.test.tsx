import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StudyPlanDialog } from "@/components/review/StudyPlanDialog";
import type { StudyPlanData } from "@/types";

const longPlan: StudyPlanData = {
  message: "已生成复习计划",
  plan: Array.from({ length: 10 }, (_, index) => ({
    day: index + 1,
    topics: [`第 ${index + 1} 天知识点`],
    tasks: [
      `完成第 ${index + 1} 天错题复盘。`,
      `整理第 ${index + 1} 天订正笔记。`,
    ],
  })),
};

describe("StudyPlanDialog", () => {
  it("keeps long study plans scrollable inside the dialog", () => {
    render(
      <StudyPlanDialog
        open
        loading={false}
        plan={longPlan}
        error={null}
        onClose={vi.fn()}
        onGenerate={vi.fn()}
      />,
    );

    const panel = screen.getByRole("dialog", { name: "生成复习计划" });
    expect(panel).toHaveClass("study-plan-dialog-panel");
    expect(panel).toHaveStyle({
      maxHeight: "calc(100vh - 2rem)",
      overflowY: "auto",
    });
    expect(screen.getByText("第 10 天")).toBeInTheDocument();
  });

  it("focuses the date field and returns focus to the opener after Escape or Close", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            打开复习计划
          </button>
          <StudyPlanDialog
            open={open}
            loading={false}
            plan={null}
            error={null}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            onGenerate={vi.fn()}
          />
        </>
      );
    }

    render(<Harness />);
    const opener = screen.getByRole("button", { name: "打开复习计划" });

    await user.click(opener);
    expect(
      screen.getByRole("dialog", { name: "生成复习计划" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText("考试日期")).toHaveFocus(),
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(opener).toHaveFocus());

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("shows generation failures and allows a validated retry", async () => {
    const user = userEvent.setup();
    const onGenerate = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <StudyPlanDialog
        open
        loading
        plan={null}
        error={null}
        onClose={onClose}
        onGenerate={onGenerate}
      />,
    );

    expect(screen.getByRole("button", { name: "处理中…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "处理中…" })).toHaveAttribute(
      "aria-busy",
      "true",
    );

    rerender(
      <StudyPlanDialog
        open
        loading={false}
        plan={null}
        error="生成失败，请重试。"
        onClose={onClose}
        onGenerate={onGenerate}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("生成失败，请重试。");
    const date = screen.getByLabelText("考试日期");
    const days = screen.getByLabelText("复习天数");
    expect(date).toBeRequired();
    const today = new Date();
    const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(date).toHaveAttribute("min", localToday);
    expect(days).toHaveAttribute("min", "1");
    expect(days).toHaveAttribute("max", "30");

    const chosenDate = new Date();
    chosenDate.setDate(chosenDate.getDate() + 28);
    const chosenLocalDate = `${chosenDate.getFullYear()}-${String(chosenDate.getMonth() + 1).padStart(2, "0")}-${String(chosenDate.getDate()).padStart(2, "0")}`;
    fireEvent.change(date, { target: { value: chosenLocalDate } });
    fireEvent.change(days, { target: { value: "31" } });
    await user.click(screen.getByRole("button", { name: "确认生成" }));
    expect(onGenerate).not.toHaveBeenCalled();

    fireEvent.change(days, { target: { value: "14" } });
    await user.click(screen.getByRole("button", { name: "确认生成" }));
    expect(onGenerate).toHaveBeenCalledExactlyOnceWith({
      exam_date: chosenLocalDate,
      days_before_exam: 14,
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
