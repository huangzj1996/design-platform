// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../src/electron-render/components/ui/tooltip';
import { initialEditorState } from '../src/electron-render/editor-state';
import { TabBar } from '../src/electron-render/TabBar';

afterEach(cleanup);

function renderTabs() {
  const user = userEvent.setup();
  const onCreate = vi.fn();
  const onSelectProject = vi.fn();
  const onCloseProject = vi.fn();
  const projects = ['A.json', 'B.json'].map((label, index) => ({
    id: `project-${index + 1}`,
    label,
    openedAt: '2026-11-29T09:00:00.000Z',
    state: { ...initialEditorState, filePath: `/design/${label}` },
  }));

  render(
    <TooltipProvider delayDuration={0}>
      <TabBar
        activeTabId="project-1"
        projects={projects}
        busy={false}
        onSelectHome={vi.fn()}
        onSelectProject={onSelectProject}
        onCloseProject={onCloseProject}
        onCreate={onCreate}
      />
    </TooltipProvider>,
  );
  return { user, onCreate, onSelectProject, onCloseProject };
}

describe('tab close affordance', () => {
  it('shows a tooltip on hover and dismisses it with Escape', async () => {
    const { user, onCreate } = renderTabs();
    await user.hover(screen.getByRole('button', { name: '新建设计稿' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('新建设计稿');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('hides each close control until its own tab is hovered or focused', () => {
    renderTabs();
    for (const label of ['A.json', 'B.json']) {
      expect(screen.getByRole('button', { name: `关闭 ${label}` })).toHaveClass(
        'opacity-0',
        'group-hover:opacity-100',
        'focus-visible:opacity-100',
        'pointer-events-none',
        'group-hover:pointer-events-auto',
        'focus-visible:pointer-events-auto',
        'rounded-full',
        'hover:bg-[#E1E2E5]',
      );
    }
  });

  it('keeps each close control inside the hover group of its own tab', () => {
    renderTabs();
    for (const label of ['A.json', 'B.json']) {
      const group = screen.getByRole('tab', { name: label }).parentElement!;
      expect(group).toHaveClass('group');
      expect(within(group).getByRole('button')).toHaveAccessibleName(
        `关闭 ${label}`,
      );
    }
  });

  it('closes only the tab whose button was pressed', async () => {
    const { user, onCloseProject, onSelectProject } = renderTabs();
    await user.click(screen.getByRole('button', { name: '关闭 B.json' }));
    expect(onCloseProject).toHaveBeenCalledExactlyOnceWith('project-2');
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it('still selects a tab when its title is clicked', async () => {
    const { user, onCloseProject, onSelectProject } = renderTabs();
    await user.click(screen.getByRole('tab', { name: 'A.json' }));
    expect(onSelectProject).toHaveBeenCalledExactlyOnceWith('project-1');
    expect(onCloseProject).not.toHaveBeenCalled();
  });
});
