import {
  ChevronDown,
  Circle,
  Frame,
  Hand,
  MousePointer2,
  Sparkles,
  Square,
  Triangle,
  Type,
} from 'lucide-react';
import { useState, type MouseEventHandler, type ReactNode } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import type { CanvasCreationTool } from './canvas-engine';

export type CanvasTool = 'pointer' | 'hand' | CanvasCreationTool;

export interface CanvasToolbarProps {
  writeLocked?: boolean;
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  onClick?: MouseEventHandler<HTMLDivElement>;
  className?: string;
}

const RAIL_BUTTON =
  'flex h-7 w-full cursor-pointer items-center justify-center rounded-lg text-[#242424] transition-colors hover:bg-[#F7F8FA]';
const ACTIVE_BUTTON =
  'border border-[#E5E7EB] bg-[#F7F8FA] shadow-[0_1px_4px_#1118270D]';

interface ToolButtonProps {
  disabled?: boolean;
  active: boolean;
  label: string;
  testId: string;
  onClick: () => void;
  children: ReactNode;
}

function ToolButton({
  disabled,
  active,
  label,
  testId,
  onClick,
  children,
}: ToolButtonProps) {
  return (
    <ControlTooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        data-testid={testId}
        onClick={onClick}
        className={`${RAIL_BUTTON} ${active ? ACTIVE_BUTTON : ''}`}
      >
        {children}
      </button>
    </ControlTooltip>
  );
}

interface ShapeMenuItem {
  type: Exclude<CanvasCreationTool, 'text' | 'frame'>;
  label: string;
  testId: string;
  icon: typeof Square;
}

const SHAPE_MENU_ITEMS: readonly ShapeMenuItem[] = [
  {
    type: 'rectangle',
    label: '矩形',
    testId: 'shape-rectangle',
    icon: Square,
  },
  {
    type: 'ellipse',
    label: '椭圆',
    testId: 'shape-ellipse',
    icon: Circle,
  },
  {
    type: 'polygon',
    label: '多边形',
    testId: 'shape-polygon',
    icon: Triangle,
  },
  {
    type: 'icon',
    label: '图标',
    testId: 'shape-icon',
    icon: Sparkles,
  },
];

export function CanvasToolbar({
  writeLocked,
  tool,
  onToolChange,
  onClick,
  className = 'left-3',
}: CanvasToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [lastShape, setLastShape] =
    useState<ShapeMenuItem['type']>('rectangle');
  const shape =
    SHAPE_MENU_ITEMS.find((item) => item.type === tool) ??
    SHAPE_MENU_ITEMS.find((item) => item.type === lastShape) ??
    SHAPE_MENU_ITEMS[0];
  const ShapeIcon = shape.icon;

  const changeTool = (next: CanvasTool) => {
    setMenuOpen(false);
    onToolChange(next);
  };

  const selectShape = (next: ShapeMenuItem['type']) => {
    setLastShape(next);
    changeTool(next);
  };

  return (
    <div
      className={`absolute top-1/2 z-10 -translate-y-1/2 ${className}`}
      onClick={onClick}
    >
      <div className="relative">
        <div
          data-testid="tool-rail"
          className="flex w-11 flex-col gap-1.5 rounded-2xl border border-[#E5E7EB] bg-white px-1.5 py-2 shadow-[0_4px_16px_#11182712]"
        >
          <ToolButton
            active={tool === 'pointer'}
            label="选择工具"
            testId="tool-pointer"
            onClick={() => changeTool('pointer')}
          >
            <MousePointer2 size={16} strokeWidth={2} />
          </ToolButton>
          <ToolButton
            active={tool === shape.type}
            label={`${shape.label}工具`}
            testId={`tool-${shape.type}`}
            disabled={writeLocked}
            onClick={() => selectShape(shape.type)}
          >
            <ShapeIcon size={16} strokeWidth={2} />
          </ToolButton>
          <ControlTooltip content="形状菜单">
            <button
              type="button"
              aria-label="形状菜单"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              data-testid="tool-expand"
              disabled={writeLocked}
              onClick={() => setMenuOpen((open) => !open)}
              className="flex h-4 w-full cursor-pointer items-center justify-center rounded-md text-[#242424] transition-colors hover:bg-[#F7F8FA]"
            >
              <ChevronDown
                size={14}
                strokeWidth={2}
                className={`transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </ControlTooltip>
          <ToolButton
            active={tool === 'text'}
            label="文字工具"
            testId="tool-text"
            disabled={writeLocked}
            onClick={() => changeTool('text')}
          >
            <Type size={16} strokeWidth={2} />
          </ToolButton>
          <ToolButton
            active={tool === 'frame'}
            label="画框"
            testId="tool-frame"
            disabled={writeLocked}
            onClick={() => changeTool('frame')}
          >
            <Frame size={16} strokeWidth={2} />
          </ToolButton>
          <ToolButton
            active={tool === 'hand'}
            label="手形工具"
            testId="tool-hand"
            onClick={() => changeTool('hand')}
          >
            <Hand size={16} strokeWidth={2} />
          </ToolButton>
        </div>

        {menuOpen && !writeLocked ? (
          <div
            role="menu"
            aria-label="形状"
            data-testid="shape-menu"
            className="absolute top-[76px] left-[49px] flex w-[180px] flex-col gap-1.5 rounded-[18px] border border-[#E7E9EE] bg-white p-4 shadow-[0_8px_28px_#00000012]"
          >
            {SHAPE_MENU_ITEMS.map(({ icon: Icon, ...item }) => (
              <button
                key={item.testId}
                type="button"
                role="menuitemradio"
                aria-checked={item.type === shape.type}
                data-testid={item.testId}
                onClick={() => selectShape(item.type)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-1 py-1 text-left text-[14px] text-[#26272B] transition-colors hover:bg-[#F6F6F6]"
              >
                <span className="flex shrink-0 items-center text-[#7A808D]">
                  <Icon size={18} strokeWidth={2} />
                </span>
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
