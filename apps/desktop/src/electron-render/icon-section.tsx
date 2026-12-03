import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import type { ElementPatch } from '@design-ai/editor-core';
import { toIconKey } from '@design-ai/editor-core/leafer';
import { iconNames as lucideIconNames } from 'lucide-react/dynamic';
import { InspectorSelect } from './inspector-select';
import { isLucideLibrary, LUCIDE_LIBRARY } from './lucide-icon';

const iconNames = new Set<string>(lucideIconNames);
const iconOptions = lucideIconNames.map((name) => (
  <option key={name} value={name}>
    {name}
  </option>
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
      <InspectorSelect
        label="图标名称"
        value={name}
        disabled={!isLucide}
        onChange={(icon) => onUpdate({ icon })}
      >
        {isLucide && iconNames.has(name) ? null : (
          <option value={name} disabled>
            {name}
          </option>
        )}
        {isLucide ? iconOptions : null}
      </InspectorSelect>
      <InspectorSelect
        label="图标库"
        value={library}
        onChange={(value) =>
          onUpdate(
            iconNames.has(toIconKey(name))
              ? { library: value }
              : { library: value, icon: 'star' },
          )
        }
      >
        {library === LUCIDE_LIBRARY ? null : (
          <option value={library} disabled>
            {library}
          </option>
        )}
        <option value={LUCIDE_LIBRARY}>{LUCIDE_LIBRARY}</option>
      </InspectorSelect>
    </section>
  );
}
