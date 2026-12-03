import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import type { ElementPatch } from '@design-ai/editor-core';
import { toIconKey } from '@design-ai/editor-core/leafer';
import { iconNames as lucideIconNames } from 'lucide-react/dynamic';
import { useState } from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { isLucideLibrary, LUCIDE_LIBRARY } from './lucide-icon';

const iconNames = new Set<string>(lucideIconNames);
const iconOptions = lucideIconNames.map((name) => (
  <SelectItem key={name} value={name}>
    {name}
  </SelectItem>
));

export default function IconSection({
  element,
  variables,
  onUpdate,
}: {
  element: Extract<DesignElement, { type: 'icon' }>;
  variables: DesignDocument['variables'];
  onUpdate: (patch: ElementPatch) => void;
}) {
  // Radix keeps closed content mounted. Mount the Lucide catalog only when needed.
  const [nameMenuOpen, setNameMenuOpen] = useState(false);
  const resolvedName = resolveVariableValue(element.icon, variables);
  const resolvedLibrary = resolveVariableValue(element.library, variables);
  const name = typeof resolvedName === 'string' ? resolvedName : element.icon;
  const library =
    typeof resolvedLibrary === 'string' ? resolvedLibrary : element.library;
  const isLucide = isLucideLibrary(library);

  return (
    <section
      data-testid="icon-section"
      className="flex shrink-0 flex-col gap-2.5 border-b border-[#E9E9E9] p-3.5"
    >
      <h2 className="flex h-[18px] items-center text-[13px]/[16px] font-medium text-[#1C1C1F]">
        图标
      </h2>
      <Select
        value={name}
        disabled={!isLucide}
        open={nameMenuOpen}
        onOpenChange={setNameMenuOpen}
        onValueChange={(icon) => onUpdate({ icon })}
      >
        <SelectTrigger
          aria-label="图标名称"
          variant="inspector"
          className="w-full"
        >
          <SelectValue>
            <span className="truncate">{name}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="w-(--radix-select-trigger-width)"
        >
          <SelectGroup>
            {name !== '' && !iconNames.has(name) ? (
              <SelectItem value={name} disabled>
                {name}
              </SelectItem>
            ) : null}
            {nameMenuOpen ? iconOptions : null}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select
        value={library}
        onValueChange={(value) =>
          onUpdate(
            iconNames.has(toIconKey(name))
              ? { library: value }
              : { library: value, icon: 'star' },
          )
        }
      >
        <SelectTrigger
          aria-label="图标库"
          variant="inspector"
          className="w-full"
        >
          <SelectValue>
            <span className="truncate">{library}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="w-(--radix-select-trigger-width)"
        >
          <SelectGroup>
            {library !== '' && library !== LUCIDE_LIBRARY ? (
              <SelectItem value={library} disabled>
                {library}
              </SelectItem>
            ) : null}
            <SelectItem value={LUCIDE_LIBRARY}>{LUCIDE_LIBRARY}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </section>
  );
}
