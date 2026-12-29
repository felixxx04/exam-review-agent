"use client";

import * as Dialog from "@radix-ui/react-dialog";
import * as Collapsible from "@radix-ui/react-collapsible";
import * as Tabs from "@radix-ui/react-tabs";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ThemeProvider, useTheme } from "next-themes";
import { Toaster, toast } from "sonner";
import {
  BookOpen,
  Check,
  ChevronRight,
  ChevronDown,
  Command,
  CircleHelp,
  FileText,
  Highlighter,
  Keyboard,
  Menu,
  Moon,
  Plus,
  ArrowRight,
  Send,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import styles from "./component-preview.module.css";

const tabs = [
  { value: "companion", label: "伴读" },
  { value: "practice", label: "练习" },
  { value: "review", label: "错题" },
];

type SidebarContentsProps = {
  onNavigate: (target: "chapter" | "answer" | "citation") => void;
  onClose?: () => void;
};

function SidebarContents({ onNavigate, onClose }: SidebarContentsProps) {
  return (
    <>
      {onClose ? (
        <Dialog.Close asChild>
          <button
            className={styles.sidebarClose}
            type="button"
            aria-label="关闭导航"
          >
            <X size={18} />
          </button>
        </Dialog.Close>
      ) : null}
      <div className={styles.courseIdentity}>
        <span className={styles.kicker}>本课程</span>
        <h1>数据结构</h1>
        <p>期末复习 · 第 04 章</p>
      </div>
      <nav className={styles.sideNav} aria-label="本章导航">
        <button
          className={cn(styles.sideNavItem, styles.sideNavActive)}
          type="button"
          onClick={() => onNavigate("chapter")}
        >
          <BookOpen size={16} />
          <span>AVL 树</span>
        </button>
        <button
          className={styles.sideNavItem}
          type="button"
          onClick={() => onNavigate("answer")}
        >
          <BookOpen size={16} />
          <span>答案解释</span>
        </button>
        <button
          className={styles.sideNavItem}
          type="button"
          onClick={() => onNavigate("citation")}
        >
          <FileText size={16} />
          <span>答案依据</span>
        </button>
      </nav>
      <div className={styles.sidebarFoot}>
        <span>本周复习进度</span>
        <strong>02 / 05</strong>
        <div className={styles.progressTrack}>
          <span />
        </div>
      </div>
    </>
  );
}

function scrollToPreviewSection(id: string, block: ScrollLogicalPosition) {
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  document.getElementById(id)?.scrollIntoView({
    behavior: prefersReducedMotion ? "auto" : "smooth",
    block,
  });
}

function PreviewContent() {
  const { resolvedTheme, setTheme } = useTheme();
  const [prompt, setPrompt] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [citationOpen, setCitationOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("companion");
  const [commandIndex, setCommandIndex] = useState(0);
  const [practiceAnswer, setPracticeAnswer] = useState<string | null>(null);
  const [practiceChecked, setPracticeChecked] = useState(false);
  const [mistakeMastered, setMistakeMastered] = useState(false);
  const [highlightTone, setHighlightTone] = useState<"gold" | "moss" | "plain">(
    "gold",
  );
  const promptRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCitationOpen(!window.matchMedia("(max-width: 720px)").matches);
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
    };

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const submitPrompt = () => {
    if (!prompt.trim()) return;
    toast.success("问题已加入当前资料对话", {
      description: "你可以继续补充问题，或回到这页的依据。",
    });
    setPrompt("");
  };

  const openPractice = () => {
    setPracticeAnswer(null);
    setPracticeChecked(false);
    setActiveTab("practice");
  };

  const navigateSidebar = (target: "chapter" | "answer" | "citation") => {
    setActiveTab("companion");
    setMobileNavOpen(false);
    if (target === "answer" || target === "citation") {
      window.setTimeout(() => {
        scrollToPreviewSection(
          target === "answer" ? "preview-answer" : "preview-citation",
          target === "answer" ? "start" : "center",
        );
      }, 0);
    }
  };

  const commandItems = [
    {
      id: "ask",
      label: "围绕这一页提问",
      hint: "跳到追问输入框",
      action: () => {
        setCommandOpen(false);
        setCommandQuery("");
        setActiveTab("companion");
        window.setTimeout(() => promptRef.current?.focus(), 180);
      },
    },
    {
      id: "plan",
      label: "加入复习计划",
      hint: "安排下一次复习",
      action: () => {
        setCommandOpen(false);
        setCommandQuery("");
        setPlanOpen(true);
      },
    },
    {
      id: "review",
      label: "打开错题复习",
      hint: "查看本章待复习内容",
      action: () => {
        setCommandOpen(false);
        setCommandQuery("");
        setActiveTab("review");
        toast.success("已打开错题复习");
      },
    },
  ].filter((item) => item.label.includes(commandQuery.trim()));
  const activeCommandIndex = commandItems.length
    ? Math.min(commandIndex, commandItems.length - 1)
    : -1;

  return (
    <Tooltip.Provider delayDuration={180}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.brandGroup}>
            <Dialog.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <Dialog.Trigger asChild>
                <button
                  className={styles.iconButton}
                  type="button"
                  aria-label="打开导航"
                >
                  <Menu size={18} />
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className={styles.dialogOverlay} />
                <Dialog.Content className={styles.mobileNavDialog}>
                  <Dialog.Title className={styles.srOnly}>
                    本章导航
                  </Dialog.Title>
                  <SidebarContents
                    onNavigate={navigateSidebar}
                    onClose={() => setMobileNavOpen(false)}
                  />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <span className={styles.brandMark}>页</span>
            <div>
              <strong className={styles.brandName}>逐页</strong>
              <span className={styles.brandCaption}>期末复习空间</span>
            </div>
          </div>

          <div className={styles.headerActions}>
            <Dialog.Root
              open={commandOpen}
              onOpenChange={(open) => {
                setCommandOpen(open);
                if (open) setCommandIndex(0);
              }}
            >
              <Dialog.Trigger asChild>
                <button
                  className={styles.commandTrigger}
                  type="button"
                  onClick={() => setCommandIndex(0)}
                >
                  <Command size={15} />
                  <span>快捷操作</span>
                  <kbd>Ctrl / ⌘ K</kbd>
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className={styles.dialogOverlay} />
                <Dialog.Content className={styles.commandDialog}>
                  <div className={styles.commandHeader}>
                    <div>
                      <Dialog.Title className={styles.dialogTitle}>
                        快捷操作
                      </Dialog.Title>
                      <Dialog.Description className={styles.dialogDescription}>
                        用一个入口继续阅读、追问或复习。
                      </Dialog.Description>
                    </div>
                    <span className={styles.commandHint}>
                      <Keyboard size={14} />
                      Ctrl / ⌘ K
                    </span>
                  </div>
                  <div className={styles.commandSearch}>
                    <Command size={16} />
                    <input
                      autoFocus
                      value={commandQuery}
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={commandOpen}
                      aria-controls="preview-command-list"
                      aria-activedescendant={
                        activeCommandIndex >= 0
                          ? `preview-command-option-${commandItems[activeCommandIndex].id}`
                          : undefined
                      }
                      onChange={(event) => {
                        setCommandQuery(event.target.value);
                        setCommandIndex(0);
                      }}
                      onKeyDown={(event) => {
                        if (!commandItems.length) return;
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setCommandIndex(
                            (index) => (index + 1) % commandItems.length,
                          );
                        }
                        if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setCommandIndex(
                            (index) =>
                              (index - 1 + commandItems.length) %
                              commandItems.length,
                          );
                        }
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commandItems[activeCommandIndex]?.action();
                        }
                      }}
                      placeholder="搜索一个动作…"
                      aria-label="搜索快捷操作"
                    />
                  </div>
                  <div
                    className={styles.commandList}
                    id="preview-command-list"
                    role="listbox"
                    aria-label="快捷操作列表"
                  >
                    {commandItems.length ? (
                      commandItems.map((item, index) => (
                        <button
                          className={cn(
                            styles.commandItem,
                            index === activeCommandIndex &&
                              styles.commandItemActive,
                          )}
                          id={`preview-command-option-${item.id}`}
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={index === activeCommandIndex}
                          onMouseEnter={() => setCommandIndex(index)}
                          onClick={item.action}
                        >
                          <span>
                            <Sparkles size={15} />
                            <strong>{item.label}</strong>
                          </span>
                          <small>{item.hint}</small>
                        </button>
                      ))
                    ) : (
                      <p className={styles.commandEmpty} role="status">
                        没有匹配的动作
                      </p>
                    )}
                  </div>
                  <Dialog.Close asChild>
                    <button className={styles.commandClose} type="button">
                      按 Esc 关闭
                    </button>
                  </Dialog.Close>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <Tooltip.Root>
              <Tooltip.Trigger asChild>
                <button
                  className={styles.iconButton}
                  type="button"
                  aria-label="切换主题"
                  onClick={() =>
                    setTheme(resolvedTheme === "dark" ? "light" : "dark")
                  }
                >
                  {resolvedTheme === "dark" ? (
                    <Sun size={17} />
                  ) : (
                    <Moon size={17} />
                  )}
                </button>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content className={styles.tooltip} sideOffset={8}>
                  {resolvedTheme === "dark"
                    ? "切换为浅色主题"
                    : "切换为深色主题"}
                  <Tooltip.Arrow className={styles.tooltipArrow} />
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          </div>
        </header>

        <div className={styles.layout}>
          <aside className={styles.sidebar} aria-label="课程导航">
            <SidebarContents onNavigate={navigateSidebar} />
          </aside>

          <main className={styles.main}>
            <div className={styles.breadcrumb}>
              <span>
                数据结构 <ChevronRight size={13} aria-hidden="true" /> 树与图{" "}
                <ChevronRight size={13} aria-hidden="true" /> 第 4 章
              </span>
              <span className={styles.status}>
                <i />
                资料已就绪
              </span>
            </div>
            <div className={styles.titleRow}>
              <div>
                <span className={styles.kicker}>围绕本页</span>
                <h2>AVL 树为什么需要旋转？</h2>
                <p>第 4 章 · 平衡二叉树</p>
              </div>
              <Tooltip.Root>
                <Tooltip.Trigger asChild>
                  <button
                    className={styles.helpButton}
                    type="button"
                    aria-label="查看页面帮助"
                  >
                    <CircleHelp size={17} />
                  </button>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content className={styles.tooltip} sideOffset={8}>
                    查看这页的阅读和复习提示
                    <Tooltip.Arrow className={styles.tooltipArrow} />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </div>

            <Tabs.Root
              className={styles.tabs}
              value={activeTab}
              onValueChange={setActiveTab}
            >
              <Tabs.List className={styles.tabList} aria-label="学习步骤">
                {tabs.map((tab) => (
                  <Tabs.Trigger
                    className={styles.tabTrigger}
                    key={tab.value}
                    value={tab.value}
                  >
                    {tab.label}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>

              <Tabs.Content className={styles.tabContent} value="companion">
                <div className={styles.workspaceGrid}>
                  <section
                    className={styles.answerColumn}
                    id="preview-answer"
                    aria-label="AI 解释"
                  >
                    <div className={styles.answerLead}>
                      <span className={styles.stepNumber}>01</span>
                      <span>先看结论</span>
                    </div>
                    <h3 className={styles.thesis}>
                      旋转修正的是树的高度，不是节点的大小顺序。
                    </h3>
                    <p className={styles.answerCopy}>
                      插入或删除节点后，某个节点的左右子树高度差可能超过{" "}
                      <em
                        className={cn(
                          styles.inlineMark,
                          styles[
                            `mark${highlightTone[0].toUpperCase()}${highlightTone.slice(1)}`
                          ],
                        )}
                      >
                        1
                      </em>
                      ，AVL
                      树因此失衡。局部旋转会改变相关节点的父子连接，让较高的一侧降下来；但它保留中序遍历顺序，所以原有的大小关系不会被打乱。
                    </p>
                    <div
                      className={styles.highlightControl}
                      aria-label="选择重点标记颜色"
                    >
                      <span>
                        <Highlighter size={14} />
                        标记重点
                      </span>
                      <div className={styles.highlightChoices}>
                        {(["gold", "moss", "plain"] as const).map((tone) => (
                          <button
                            className={cn(
                              styles.highlightChoice,
                              styles[
                                `choice${tone[0].toUpperCase()}${tone.slice(1)}`
                              ],
                            )}
                            key={tone}
                            type="button"
                            aria-label={
                              tone === "gold"
                                ? "金色标记"
                                : tone === "moss"
                                  ? "苔绿色标记"
                                  : "取消标记"
                            }
                            title={
                              tone === "gold"
                                ? "金色标记"
                                : tone === "moss"
                                  ? "苔绿色标记"
                                  : "取消标记"
                            }
                            aria-pressed={highlightTone === tone}
                            onClick={() => setHighlightTone(tone)}
                          />
                        ))}
                      </div>
                    </div>
                    <div className={styles.askBlock}>
                      <label htmlFor="preview-follow-up">继续追问</label>
                      <div className={styles.askInput}>
                        <input
                          ref={promptRef}
                          id="preview-follow-up"
                          value={prompt}
                          onChange={(event) => setPrompt(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") submitPrompt();
                          }}
                          placeholder="例如：单旋和双旋怎么判断？"
                        />
                        <button
                          type="button"
                          aria-label="发送问题"
                          disabled={!prompt.trim()}
                          onClick={submitPrompt}
                        >
                          <Send size={16} />
                        </button>
                      </div>
                    </div>
                  </section>

                  <aside
                    className={styles.evidenceColumn}
                    id="preview-citation"
                    aria-label="答案依据"
                  >
                    <div className={styles.evidenceHeader}>
                      <span>答案依据</span>
                      <span className={styles.checked}>
                        <Check size={13} />
                        已核对
                      </span>
                    </div>
                    <div className={styles.sourceRow}>
                      <FileText size={17} />
                      <div>
                        <strong>树与图讲义.pdf</strong>
                        <span>第 18–19 页 · 平衡二叉树</span>
                      </div>
                    </div>
                    <Collapsible.Root
                      className={styles.citationBox}
                      open={citationOpen}
                      onOpenChange={setCitationOpen}
                    >
                      <div className={styles.citationHeader}>
                        <span>原文摘录</span>
                        <Collapsible.Trigger asChild>
                          <button
                            className={styles.citationToggle}
                            type="button"
                          >
                            {citationOpen ? "收起出处" : "展开出处"}
                            <ChevronDown size={14} data-open={citationOpen} />
                          </button>
                        </Collapsible.Trigger>
                      </div>
                      <Collapsible.Content className={styles.citationContent}>
                        <blockquote>
                          “高度差超过 1
                          时，通过局部旋转恢复平衡，保持中序遍历顺序。”
                        </blockquote>
                        <span className={styles.citationMeta}>
                          树与图讲义.pdf · 第 18–19 页 · 点击可展开原文
                        </span>
                      </Collapsible.Content>
                    </Collapsible.Root>
                    <div className={styles.tags}>
                      <span>平衡因子</span>
                      <span>局部旋转</span>
                      <span>中序遍历</span>
                    </div>
                    <Dialog.Root open={planOpen} onOpenChange={setPlanOpen}>
                      <Dialog.Trigger asChild>
                        <button className={styles.planButton} type="button">
                          <Plus size={16} />
                          加入复习计划
                        </button>
                      </Dialog.Trigger>
                      <Dialog.Portal>
                        <Dialog.Overlay className={styles.dialogOverlay} />
                        <Dialog.Content className={styles.dialogContent}>
                          <Dialog.Title className={styles.dialogTitle}>
                            加入复习计划
                          </Dialog.Title>
                          <Dialog.Description
                            className={styles.dialogDescription}
                          >
                            为“AVL 树”安排下一次复习时间。
                          </Dialog.Description>
                          <div className={styles.dialogOptions}>
                            <Dialog.Close asChild>
                              <button
                                type="button"
                                onClick={() => toast.success("已安排明天复习")}
                              >
                                明天
                              </button>
                            </Dialog.Close>
                            <Dialog.Close asChild>
                              <button
                                type="button"
                                onClick={() => toast.success("已安排本周复习")}
                              >
                                本周
                              </button>
                            </Dialog.Close>
                          </div>
                          <Dialog.Close asChild>
                            <button
                              className={styles.dialogClose}
                              type="button"
                            >
                              稍后再定
                            </button>
                          </Dialog.Close>
                          <Dialog.Close asChild>
                            <button
                              className={styles.dialogX}
                              type="button"
                              aria-label="关闭复习计划"
                            >
                              <X size={17} />
                            </button>
                          </Dialog.Close>
                        </Dialog.Content>
                      </Dialog.Portal>
                    </Dialog.Root>
                  </aside>
                </div>
                <div className={styles.nextStep}>
                  <div>
                    <span>下一步</span>
                    <strong>用 3 道题检验理解</strong>
                  </div>
                  <button type="button" onClick={openPractice}>
                    开始练习 <ArrowRight size={16} />
                  </button>
                </div>
              </Tabs.Content>

              <Tabs.Content className={styles.tabContent} value="practice">
                <div className={styles.practicePanel}>
                  <div className={styles.practiceMeta}>
                    <span>本章练习</span>
                    <span>第 1 题 · 单选</span>
                  </div>
                  <h3>AVL 树通过旋转恢复平衡时，保持不变的是？</h3>
                  <p>选出最能说明旋转作用的一项。</p>
                  <div className={styles.practiceOptions}>
                    {[
                      ["A", "中序遍历的顺序"],
                      ["B", "每个节点的树高"],
                      ["C", "节点插入的先后顺序"],
                    ].map(([key, label]) => (
                      <button
                        className={cn(
                          styles.practiceOption,
                          practiceAnswer === key &&
                            styles.practiceOptionSelected,
                          practiceChecked &&
                            key === "A" &&
                            styles.practiceOptionCorrect,
                          practiceChecked &&
                            practiceAnswer === key &&
                            key !== "A" &&
                            styles.practiceOptionWrong,
                        )}
                        key={key}
                        type="button"
                        aria-pressed={practiceAnswer === key}
                        disabled={practiceChecked}
                        onClick={() => setPracticeAnswer(key)}
                      >
                        <span>{key}</span>
                        {label}
                      </button>
                    ))}
                  </div>
                  {practiceChecked ? (
                    <p className={styles.answerFeedback} role="status">
                      {practiceAnswer === "A"
                        ? "回答正确。旋转改变连接关系，但保持二叉搜索树的中序次序。"
                        : "再留意旋转前后的中序遍历：节点的相对大小顺序不会改变。"}
                    </p>
                  ) : null}
                  <div className={styles.practiceActions}>
                    <button
                      className={styles.primaryButton}
                      type="button"
                      disabled={!practiceAnswer && !practiceChecked}
                      onClick={() => {
                        if (practiceChecked) {
                          setPracticeAnswer(null);
                          setPracticeChecked(false);
                        } else {
                          setPracticeChecked(true);
                        }
                      }}
                    >
                      {practiceChecked ? "再练一次" : "提交答案"}
                    </button>
                    <button
                      className={styles.textAction}
                      type="button"
                      onClick={() => setActiveTab("companion")}
                    >
                      回到讲义与回答
                    </button>
                  </div>
                </div>
              </Tabs.Content>
              <Tabs.Content className={styles.tabContent} value="review">
                <div className={styles.practicePanel}>
                  <div className={styles.practiceMeta}>
                    <span>本章错题</span>
                    <span>
                      {mistakeMastered ? "已掌握 1 / 1" : "待复习 1 道"}
                    </span>
                  </div>
                  <h3>
                    {mistakeMastered
                      ? "这道题已标记为掌握"
                      : "回看容易混淆的概念"}
                  </h3>
                  <div className={styles.mistakeSummary}>
                    <span>AVL 树 · 平衡因子</span>
                    <p>
                      上次容易把高度差与旋转方向混在一起。先回忆：旋转保持什么顺序不变？
                    </p>
                  </div>
                  <div className={styles.practiceActions}>
                    <button
                      className={styles.primaryButton}
                      type="button"
                      onClick={openPractice}
                    >
                      再练一道 <ArrowRight size={16} />
                    </button>
                    <button
                      className={styles.textAction}
                      type="button"
                      onClick={() => {
                        setMistakeMastered((value) => !value);
                        toast.success(
                          mistakeMastered ? "已放回待复习" : "已标记为掌握",
                        );
                      }}
                    >
                      {mistakeMastered ? "撤销掌握" : "标记为掌握"}
                    </button>
                  </div>
                </div>
              </Tabs.Content>
            </Tabs.Root>
          </main>
        </div>
        <Toaster position="bottom-right" richColors closeButton />
      </div>
    </Tooltip.Provider>
  );
}

export function ComponentPreview() {
  return (
    <ThemeProvider
      attribute="data-theme"
      defaultTheme="light"
      enableSystem={false}
    >
      <PreviewContent />
    </ThemeProvider>
  );
}
