import {
  Ellipsis,
  FilePlus2,
  Folder,
  LayoutGrid,
  List,
  LoaderCircle,
  PencilLine,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type {
  RenameDesignFileResult,
  SessionProject,
} from '../electron-preload/contract';
import { fileErrorSummary } from './file-error-summary';
import {
  formatOpenedAt,
  sortRecords,
  splitFilePath,
  type BrowseCategory,
} from './home-records';

type ViewMode = 'grid' | 'list';

export interface HomeProps {
  /** Designs the user can reopen; the home page orders them by category. */
  records: SessionProject[];
  opening: boolean;
  creating: boolean;
  managing: boolean;
  onOpen: () => void;
  onCreate: () => void;
  onOpenRecord: (filePath: string) => void;
  onRenameRecord: (
    filePath: string,
    newName: string,
  ) => Promise<RenameDesignFileResult | undefined>;
  onDeleteRecord: (filePath: string) => Promise<void>;
}

interface CategoryTabProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

function categoryTabClassName(active: boolean, disabled: boolean): string {
  if (active) {
    return 'cursor-pointer bg-[#E7E8EB] font-medium text-[#1A1A1A]';
  }
  if (disabled) {
    return 'cursor-not-allowed text-[#C2C3C9]';
  }
  return 'cursor-pointer text-[#8A8C93] hover:bg-[#EDEEF0]';
}

function CategoryTab({
  label,
  active = false,
  disabled = false,
  onClick,
}: CategoryTabProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-[30px] items-center rounded-[10px] px-3 text-[13px] transition-colors ${categoryTabClassName(
        active,
        disabled,
      )}`}
    >
      {label}
    </button>
  );
}

interface ViewButtonProps {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ViewButton({ label, active, onClick, children }: ViewButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`flex h-6 w-7 cursor-pointer items-center justify-center rounded-[7px] transition-colors ${
        active
          ? 'bg-[#E7E8EB] text-[#1A1A1A]'
          : 'text-[#9A9AA2] hover:text-[#1A1A1A]'
      }`}
    >
      {children}
    </button>
  );
}

interface EmptyStateProps {
  opening: boolean;
  creating: boolean;
  onOpen: () => void;
  onCreate: () => void;
}

function EmptyState({ opening, creating, onOpen, onCreate }: EmptyStateProps) {
  const busy = opening || creating;
  return (
    <section
      data-testid="home-empty"
      className="grid min-h-0 flex-1 place-items-center py-8"
    >
      <div className="w-full max-w-[560px] rounded-[14px] border border-[#ECEDEF] bg-white px-10 py-12 text-center shadow-[0_1px_2px_#00000008]">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#F6F6F6] text-[#9A9AA2]">
          <FilePlus2 size={24} strokeWidth={1.8} />
        </div>
        <h1 className="mt-6 text-[20px] font-semibold text-[#1A1A1A]">
          还没有设计稿
        </h1>
        <p className="mx-auto mt-2 max-w-[380px] text-[13px] leading-6 text-[#8A8C93]">
          打开 JSON 设计稿、导入 Pencil
          设计稿，或新建一份空白设计稿，开始你的设计。
        </p>
        <div className="mt-7 flex items-center justify-center gap-3">
          <button
            type="button"
            data-testid="home-open"
            disabled={busy}
            onClick={onOpen}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-[#1A1A1A] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#333333] disabled:cursor-progress disabled:opacity-60"
          >
            {opening ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : null}
            {opening ? '正在打开…' : '打开设计稿'}
          </button>
          <button
            type="button"
            data-testid="home-create"
            disabled={busy}
            onClick={onCreate}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-[#E7E8EA] bg-white px-4 text-[13px] font-medium text-[#1A1A1A] transition-colors hover:bg-[#F6F6F6] disabled:cursor-progress disabled:opacity-60"
          >
            {creating ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : null}
            {creating ? '正在新建…' : '新建设计稿'}
          </button>
        </div>
        <button
          type="button"
          data-testid="home-import"
          disabled={busy}
          onClick={onOpen}
          className="mt-4 cursor-pointer text-[12px] text-[#8A8C93] underline-offset-4 transition-colors hover:text-[#1A1A1A] hover:underline disabled:cursor-progress disabled:opacity-60"
        >
          导入 Pencil 设计稿
        </button>
      </div>
    </section>
  );
}

/** Decorative page thumbnails standing in for a file preview. */
function FilePreview() {
  return (
    <span
      aria-hidden="true"
      className="relative block h-[214px] w-full shrink-0 overflow-hidden rounded-t-[13px] bg-[#F7F8F9]"
    >
      <span className="absolute left-1/2 top-1/2 block h-[170px] w-[278px] -translate-x-1/2 -translate-y-1/2">
        <span className="absolute left-0 top-0 block h-[92px] w-[150px] rounded-[6px] bg-white" />
        <span className="absolute left-[12px] top-[12px] block h-[6px] w-[52px] rounded-[3px] bg-[#D8DADE]" />
        <span className="absolute left-[12px] top-[24px] block h-[4px] w-[88px] rounded-[2px] bg-[#EDEEF0]" />
        <span className="absolute left-[162px] top-0 block h-[92px] w-[116px] rounded-[6px] bg-white" />
        <span className="absolute left-[174px] top-[12px] block h-[6px] w-[52px] rounded-[3px] bg-[#D8DADE]" />
        <span className="absolute left-[174px] top-[24px] block h-[4px] w-[88px] rounded-[2px] bg-[#EDEEF0]" />
        <span className="absolute left-0 top-[104px] block h-[66px] w-[124px] rounded-[6px] bg-white" />
        <span className="absolute left-[12px] top-[116px] block h-[6px] w-[52px] rounded-[3px] bg-[#D8DADE]" />
        <span className="absolute left-[12px] top-[128px] block h-[4px] w-[88px] rounded-[2px] bg-[#EDEEF0]" />
        <span className="absolute left-[136px] top-[104px] block h-[66px] w-[60px] rounded-[6px] bg-white" />
        <span className="absolute left-[144px] top-[112px] block h-[50px] w-[44px] rounded-[4px] bg-[#111111]" />
      </span>
    </span>
  );
}

interface RecordMetaProps {
  record: SessionProject;
  now: Date;
}

/** File name, directory and last open time shared by both views. */
function RecordMeta({ record, now }: RecordMetaProps) {
  const { directory, fileName } = splitFilePath(record.filePath);
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <Folder
          aria-hidden="true"
          size={13}
          strokeWidth={1.8}
          className="shrink-0 text-[#A0A2A8]"
        />
        {directory === null ? null : (
          <span className="truncate text-[12px] text-[#9A9AA2]">
            {directory} /
          </span>
        )}
        <span className="truncate text-[13px] font-semibold text-[#1A1A1A]">
          {fileName}
        </span>
      </span>
      <span className="text-[12px] text-[#9A9AA2]">
        打开于 {formatOpenedAt(record.openedAt, now)}
      </span>
    </>
  );
}

interface RecordCardProps {
  record: SessionProject;
  view: ViewMode;
  now: Date;
  busy: boolean;
  onOpenRecord: (filePath: string) => void;
  onRenameRecord: HomeProps['onRenameRecord'];
  onDeleteRecord: HomeProps['onDeleteRecord'];
}

function RecordCard({
  record,
  view,
  now,
  busy,
  onOpenRecord,
  onRenameRecord,
  onDeleteRecord,
}: RecordCardProps) {
  const { fileName } = splitFilePath(record.filePath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(fileName);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const nameInputId = useId();
  const dialogTitleId = useId();
  const nameError = newName.trim() === '' ? '文件名不能为空' : null;
  const dialogError = nameError ?? submitError;

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const closeOnOutsidePress = (event: MouseEvent) => {
      if (
        menuRef.current !== null &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    const closeOnViewportChange = () => setMenuOpen(false);
    document.addEventListener('mousedown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnViewportChange);
    window.addEventListener('scroll', closeOnViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnViewportChange);
      window.removeEventListener('scroll', closeOnViewportChange, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!renaming) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        setNewName(fileName);
        setRenaming(false);
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [busy, fileName, renaming]);

  const toggleMenu = () => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const trigger = menuTriggerRef.current;
    const rect = trigger?.getBoundingClientRect();
    if (rect === undefined) {
      setMenuPosition({ top: 0, left: 0 });
      setMenuOpen(true);
      return;
    }
    const menuWidth = 132;
    const menuHeight = 76;
    const opensAbove = rect.bottom + menuHeight + 8 > window.innerHeight;
    setMenuPosition({
      top: opensAbove
        ? Math.max(8, rect.top - menuHeight - 4)
        : rect.bottom + 4,
      left: Math.max(
        8,
        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8),
      ),
    });
    setMenuOpen(true);
  };

  const openRename = () => {
    setMenuOpen(false);
    setNewName(fileName);
    setSubmitError(null);
    setRenaming(true);
  };

  const cancelRename = () => {
    setNewName(fileName);
    setSubmitError(null);
    setRenaming(false);
  };

  const submitRename = async () => {
    if (submittingRef.current || busy || newName.trim() === '') {
      return;
    }
    submittingRef.current = true;
    setSubmitError(null);
    try {
      const result = await onRenameRecord(record.filePath, newName.trim());
      if (result?.status === 'renamed') {
        setRenaming(false);
      } else if (result?.status === 'failed') {
        setSubmitError(
          `无法重命名设计稿。${fileErrorSummary(result.errors[0])}`,
        );
      }
    } catch {
      setSubmitError('无法重命名设计稿。请检查文件名和文件位置后重试。');
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <article
      className={cn(
        'relative min-w-0 border border-border bg-card transition-colors hover:border-input',
        view === 'grid'
          ? 'flex h-[300px] flex-col rounded-[14px]'
          : 'rounded-[12px]',
      )}
    >
      <ControlTooltip
        content={record.filePath}
        disabledClassName="min-h-0 w-full flex-1 cursor-progress"
      >
        <button
          type="button"
          data-testid="home-project"
          data-file-path={record.filePath}
          disabled={busy}
          onClick={() => onOpenRecord(record.filePath)}
          className={cn(
            'flex min-w-0 w-full flex-1 cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-progress disabled:opacity-60',
            view === 'grid'
              ? 'min-h-0 flex-col'
              : 'items-center gap-4 px-4 py-3 pr-10',
          )}
        >
          {view === 'grid' ? (
            <FilePreview />
          ) : (
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-[8px] bg-[#F7F8F9] text-[#A0A2A8]"
            >
              <Folder size={16} strokeWidth={1.6} />
            </span>
          )}
          <span
            className={cn(
              'flex min-w-0 flex-1 flex-col gap-1.5',
              view === 'grid' ? 'min-h-0 justify-center px-3.5 pr-10' : '',
            )}
          >
            <RecordMeta record={record} now={now} />
          </span>
        </button>
      </ControlTooltip>

      <div
        ref={menuRef}
        className={cn(
          'absolute right-2 z-20',
          view === 'grid' ? 'bottom-10' : 'top-1.5',
        )}
      >
        <ControlTooltip content="更多操作">
          <Button
            ref={menuTriggerRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="rounded-lg bg-card text-[#6E6E76] shadow-xs"
            aria-label={`更多操作 ${fileName}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid="home-file-actions-toggle"
            disabled={busy}
            onClick={toggleMenu}
          >
            <Ellipsis />
          </Button>
        </ControlTooltip>
        {menuOpen ? (
          <div
            role="menu"
            aria-label={`${fileName} 文件操作`}
            style={{ top: menuPosition.top, left: menuPosition.left }}
            className="fixed z-30 w-[132px] rounded-[10px] border border-[#E7E8EA] bg-white p-1 shadow-[0_8px_24px_#0000001A]"
          >
            <button
              type="button"
              role="menuitem"
              aria-label={`重命名 ${fileName}`}
              className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[13px] text-[#1A1A1A] hover:bg-[#F4F4F5]"
              onClick={openRename}
            >
              <PencilLine size={14} strokeWidth={1.8} />
              重命名
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={`删除 ${fileName}`}
              className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[13px] text-[#C94040] hover:bg-[#FFF1F0]"
              onClick={() => {
                setMenuOpen(false);
                void onDeleteRecord(record.filePath);
              }}
            >
              <Trash2 size={14} strokeWidth={1.8} />
              删除
            </button>
          </div>
        ) : null}
      </div>

      {renaming ? (
        <div
          role="presentation"
          className="fixed inset-0 z-50 grid place-items-center bg-black/20 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) {
              cancelRename();
            }
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            aria-label="重命名设计稿"
            className="w-full max-w-[420px] rounded-[14px] border border-[#E7E8EA] bg-white p-5 shadow-[0_20px_60px_#0000002E]"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRename();
            }}
          >
            <h2
              id={dialogTitleId}
              className="text-[16px] font-semibold text-[#1A1A1A]"
            >
              重命名设计稿
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-[#8A8C93]">
              修改文件名，原有目录和扩展名保持不变。
            </p>
            <FieldGroup className="mt-4 gap-4">
              <Field data-disabled={busy} data-invalid={dialogError !== null}>
                <FieldLabel htmlFor={nameInputId}>文件名</FieldLabel>
                <Input
                  id={nameInputId}
                  aria-label="文件名"
                  aria-invalid={dialogError === null ? undefined : true}
                  value={newName}
                  disabled={busy}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => {
                    setNewName(event.target.value);
                    setSubmitError(null);
                  }}
                />
                {dialogError === null ? null : (
                  <p
                    role="alert"
                    data-testid="rename-error"
                    className="text-[12px] text-[#C94040]"
                  >
                    {dialogError}
                  </p>
                )}
              </Field>
            </FieldGroup>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={cancelRename}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busy || nameError !== null}
              >
                {busy ? <LoaderCircle className="animate-spin" /> : null}
                保存
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </article>
  );
}

interface RecordListProps {
  records: SessionProject[];
  view: ViewMode;
  now: Date;
  busy: boolean;
  onOpenRecord: (filePath: string) => void;
  onRenameRecord: HomeProps['onRenameRecord'];
  onDeleteRecord: HomeProps['onDeleteRecord'];
}

function RecordList({
  records,
  view,
  now,
  busy,
  onOpenRecord,
  onRenameRecord,
  onDeleteRecord,
}: RecordListProps) {
  return (
    <section
      aria-label="设计稿记录"
      className="min-h-0 flex-1 overflow-auto"
      data-testid="home-records"
    >
      <div
        className={
          view === 'grid'
            ? 'grid grid-cols-2 content-start gap-5 lg:grid-cols-3 2xl:grid-cols-4'
            : 'flex flex-col gap-2'
        }
      >
        {records.map((record) => (
          <RecordCard
            key={record.filePath}
            record={record}
            view={view}
            now={now}
            busy={busy}
            onOpenRecord={onOpenRecord}
            onRenameRecord={onRenameRecord}
            onDeleteRecord={onDeleteRecord}
          />
        ))}
      </div>
    </section>
  );
}

/** Home page shell: browse controls and the actual design records. */
export function Home({
  records,
  opening,
  creating,
  managing,
  onOpen,
  onCreate,
  onOpenRecord,
  onRenameRecord,
  onDeleteRecord,
}: HomeProps) {
  const [category, setCategory] = useState<BrowseCategory>('recent');
  const [view, setView] = useState<ViewMode>('grid');
  const busy = opening || creating || managing;
  const now = new Date();
  const sorted = sortRecords(records, category);

  return (
    <main
      data-testid="home"
      className="flex min-h-0 flex-1 flex-col gap-[22px] bg-[#F6F6F6] px-8 py-7"
    >
      <div className="flex h-8 shrink-0 items-center justify-between">
        <div
          role="group"
          aria-label="浏览范围"
          className="flex items-center gap-1"
        >
          <CategoryTab
            label="文件"
            active={category === 'files'}
            onClick={() => setCategory('files')}
          />
          <CategoryTab
            label="最近使用"
            active={category === 'recent'}
            onClick={() => setCategory('recent')}
          />
          <CategoryTab label="草稿" disabled />
          <CategoryTab label="设计系统" disabled />
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="home-open"
            disabled={busy}
            onClick={onOpen}
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-[#1A1A1A] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#333333] disabled:cursor-progress disabled:opacity-60"
          >
            {opening ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : null}
            {opening ? '正在打开…' : '打开设计稿'}
          </button>
          <div
            role="group"
            aria-label="视图"
            className="flex items-center gap-[2px] rounded-[10px] bg-white p-[3px]"
          >
            <ViewButton
              label="网格视图"
              active={view === 'grid'}
              onClick={() => setView('grid')}
            >
              <LayoutGrid size={14} strokeWidth={2} />
            </ViewButton>
            <ViewButton
              label="列表视图"
              active={view === 'list'}
              onClick={() => setView('list')}
            >
              <List size={14} strokeWidth={2} />
            </ViewButton>
          </div>
        </div>
      </div>

      {sorted.length === 0 ? (
        <EmptyState
          opening={opening}
          creating={creating}
          onOpen={onOpen}
          onCreate={onCreate}
        />
      ) : (
        <RecordList
          records={sorted}
          view={view}
          now={now}
          busy={busy}
          onOpenRecord={onOpenRecord}
          onRenameRecord={onRenameRecord}
          onDeleteRecord={onDeleteRecord}
        />
      )}
    </main>
  );
}
