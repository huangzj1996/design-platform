// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TooltipProvider } from '../src/electron-render/components/ui/tooltip';
import { initialEditorState } from '../src/electron-render/editor-state';
import { TabBar } from '../src/electron-render/TabBar';
import type { ProjectTab } from '../src/electron-render/workspace';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let container: HTMLDivElement;
let root: Root;
let onSelectHome: () => void;
let onSelectProject: (projectId: string) => void;
let onCloseProject: (projectId: string) => void;
let onCreate: () => void;

function project(id: string, label: string, filePath: string): ProjectTab {
  return {
    id,
    label,
    openedAt: '2026-11-29T09:00:00.000Z',
    state: { ...initialEditorState, filePath },
  };
}

const projects = [
  project('project-1', 'A.json', '/design/A.json'),
  project('project-2', 'B.json', '/design/B.json'),
];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

beforeEach(async () => {
  container = document.createElement('div');
  document.body.append(container);
  onSelectHome = vi.fn<() => void>();
  onSelectProject = vi.fn<(projectId: string) => void>();
  onCloseProject = vi.fn<(projectId: string) => void>();
  onCreate = vi.fn<() => void>();
  root = createRoot(container);
  await act(async () => {
    root.render(
      <TooltipProvider delayDuration={0}>
        <TabBar
          activeTabId="project-1"
          projects={projects}
          busy={false}
          onSelectHome={onSelectHome}
          onSelectProject={onSelectProject}
          onCloseProject={onCloseProject}
          onCreate={onCreate}
        />
      </TooltipProvider>,
    );
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

function closeButton(label: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    `[aria-label="关闭 ${label}"]`,
  );
  if (button === null) {
    throw new Error(`Close button for ${label} not found`);
  }
  return button;
}

describe('tab close affordance', () => {
  it('shows a tooltip on hover and dismisses it with Escape', async () => {
    const trigger = container.querySelector('[data-testid="tab-create"]')!;
    await act(async () => {
      trigger.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerType: 'mouse',
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      '新建设计稿',
    );
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('hides each close control until its own tab is hovered or focused', () => {
    for (const label of ['A.json', 'B.json']) {
      const close = closeButton(label);
      const classes = close.className.split(/\s+/);
      expect(classes).toContain('opacity-0');
      expect(classes).toContain('group-hover:opacity-100');
      expect(classes).toContain('focus-visible:opacity-100');
      expect(classes).toContain('pointer-events-none');
      expect(classes).toContain('group-hover:pointer-events-auto');
      expect(classes).toContain('focus-visible:pointer-events-auto');
      expect(classes).toContain('rounded-full');
      expect(classes).toContain('hover:bg-[#E1E2E5]');
    }
  });

  it('keeps each close control inside the hover group of its own tab', () => {
    const closeA = closeButton('A.json');
    const closeB = closeButton('B.json');
    const groupA = closeA.parentElement;
    const groupB = closeB.parentElement;

    expect(groupA?.classList.contains('group')).toBe(true);
    expect(groupB?.classList.contains('group')).toBe(true);
    expect(groupA).not.toBe(groupB);
    expect(groupA?.querySelectorAll('[data-testid="tab-close"]')).toHaveLength(
      1,
    );
    expect(groupA?.querySelector('[role="tab"]')?.textContent).toContain(
      'A.json',
    );
    expect(groupB?.querySelector('[role="tab"]')?.textContent).toContain(
      'B.json',
    );
  });

  it('closes only the tab whose button was pressed', async () => {
    await act(async () => {
      closeButton('B.json').click();
    });

    expect(onCloseProject).toHaveBeenCalledExactlyOnceWith('project-2');
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it('still selects a tab when its title is clicked', async () => {
    const tab = [
      ...container.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((candidate) => candidate.textContent?.includes('A.json'));
    await act(async () => {
      tab?.click();
    });

    expect(onSelectProject).toHaveBeenCalledExactlyOnceWith('project-1');
    expect(onCloseProject).not.toHaveBeenCalled();
  });
});
