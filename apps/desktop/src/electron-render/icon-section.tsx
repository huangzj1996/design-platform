import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import type { ElementPatch } from '@design-ai/editor-core';
import { toIconKey } from '@design-ai/editor-core/leafer';
import { iconNames as lucideIconNames } from 'lucide-react/dynamic';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { IconPicker } from './icon-picker';
import { isLucideLibrary, LUCIDE_LIBRARY } from './lucide-icon';

const iconNames = new Set<string>(lucideIconNames);

export default function IconSection({
  element,
  variables,
  onUpdate,
}: {
  element: Extract<DesignElement, { type: 'icon' }>;
  variables: DesignDocument['variables'];
  onUpdate: (patch: ElementPatch) => void;
}) {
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
      <IconPicker
        key={element.id}
        value={name}
        disabled={!isLucide}
        onSelect={(icon) => onUpdate({ icon })}
      />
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
