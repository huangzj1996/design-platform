import { Folder, House, LoaderCircle, Plus, Square, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { McpSettings } from './mcp/McpSettings';
import { HOME_TAB_ID, projectFileName, type ProjectTab } from './workspace';

interface TaskStatus {
  clientName: string;
  task: { stop(): void };
}

export interface TabBarProps {
  activeTabId: string;
  projects: ProjectTab[];
  runningTasks?: ReadonlyMap<string, TaskStatus>;
  /** An open or create request is in flight; the add action waits. */
  busy: boolean;
  onSelectHome: () => void;
  onSelectProject: (projectId: string) => void;
  onCloseProject: (projectId: string) => void;
  onCreate: () => void;
}

interface TabButtonProps {
  active: boolean;
  icon: ReactNode;
  label: string;
  running?: TaskStatus;
  unsaved?: boolean;
  disabled: boolean;
  onClick: () => void;
  onClose?: () => void;
}

function TabButton({
  active,
  icon,
  label,
  running,
  unsaved = false,
  disabled,
  onClick,
  onClose,
}: TabButtonProps) {
  return (
    <div
      role="presentation"
      className={cn(
        'group flex max-w-[252px] shrink-0 items-center rounded-full transition-colors',
        active
          ? 'bg-[#EDEEF0] text-[#1A1A1A]'
          : 'text-[#9A9AA2] hover:bg-[#F4F4F5]',
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        disabled={disabled}
        onClick={onClick}
        className="flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium disabled:cursor-progress"
      >
        <span
          className={`flex shrink-0 items-center ${active ? 'text-[#6E6E76]' : 'text-[#9A9AA2]'}`}
        >
          {icon}
        </span>
        <span className="truncate">{label}</span>
        {unsaved ? (
          <span
            aria-label="有未保存的修改"
            data-testid="tab-unsaved"
            className="size-1.5 shrink-0 rounded-full bg-[#C2C3C9]"
          />
        ) : null}
      </button>
      {running && (
        <ControlTooltip
          content={`停止 ${running.clientName} 对 ${label} 的写入`}
        >
          <Button
            size="xs"
            variant="ghost"
            aria-label={`停止 ${running.clientName} 对 ${label} 的写入`}
            className="max-w-28 shrink-0 gap-1 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100"
            onClick={() => running.task.stop()}
          >
            <Square className="size-2.5 fill-current" />
            <span className="truncate">{running.clientName} 写入中</span>
          </Button>
        </ControlTooltip>
      )}
      {onClose === undefined ? null : (
        <ControlTooltip content={`关闭 ${label}`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="pointer-events-none mr-1 rounded-full opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-[#E1E2E5] focus-visible:pointer-events-auto focus-visible:opacity-100"
            aria-label={`关闭 ${label}`}
            data-testid="tab-close"
            disabled={disabled}
            onClick={onClose}
          >
            <X />
          </Button>
        </ControlTooltip>
      )}
    </div>
  );
}

/** Shared top tab bar for the home page and every open design. */
export function TabBar({
  activeTabId,
  projects,
  runningTasks,
  busy,
  onSelectHome,
  onSelectProject,
  onCloseProject,
  onCreate,
}: TabBarProps) {
  return (
    <nav
      data-testid="tab-bar"
      className="flex h-10 max-w-full min-w-0 items-center rounded-full border border-[#ECEDEF] bg-white px-1.5 shadow-[0_1px_3px_#0000000F]"
    >
      <div
        role="tablist"
        aria-label="项目标签"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        <TabButton
          active={activeTabId === HOME_TAB_ID}
          icon={<House size={14} strokeWidth={2} />}
          label="主页"
          disabled={busy}
          onClick={onSelectHome}
        />
        {projects.map((project) => (
          <TabButton
            key={project.id}
            active={activeTabId === project.id}
            icon={<Folder size={13} strokeWidth={2} />}
            label={
              runningTasks?.has(project.id)
                ? (projectFileName(project) ?? project.label)
                : project.label
            }
            running={runningTasks?.get(project.id)}
            disabled={busy}
            unsaved={
              project.state.dirty || project.state.saveStatus === 'error'
            }
            onClick={() => onSelectProject(project.id)}
            onClose={() => onCloseProject(project.id)}
          />
        ))}
      </div>
      <span
        aria-hidden="true"
        className="mx-1 h-4 w-px shrink-0 bg-[#E7E8EA]"
      />
      <ControlTooltip content="新建设计稿">
        <Button
          type="button"
          aria-label="新建设计稿"
          data-testid="tab-create"
          disabled={busy}
          onClick={onCreate}
          variant="ghost"
          size="xs"
          className="cursor-pointer rounded-lg text-[#9A9AA2] disabled:cursor-progress"
        >
          {busy ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Plus className="size-3.5" strokeWidth={2} />
          )}
        </Button>
      </ControlTooltip>
      <McpSettings />
    </nav>
  );
}
