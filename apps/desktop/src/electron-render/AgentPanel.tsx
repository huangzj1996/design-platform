import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  initialSampleAgent,
  sampleAgentActivity,
  sampleAgents,
  type AgentToolCall,
  type SampleAgent,
} from './agent-panel-data';
import { ScrollArea } from './ScrollArea';

const runningAgentCount = sampleAgents.filter(
  (agent) => agent.status === 'running',
).length;

function AgentToolRow({ tool }: { tool: AgentToolCall }) {
  return (
    <Collapsible className="rounded-xl border border-[#E8EAEE] bg-white shadow-[0_1px_2px_#00000008]">
      <CollapsibleTrigger
        type="button"
        className="group flex h-[26px] w-full cursor-pointer items-center justify-between gap-2 rounded-[11px] px-2 text-left text-xs text-[#1F2937] hover:bg-[#F8F9FB] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-[#E9FFF4] text-[#12B76A]">
            <Check size={9} strokeWidth={3} aria-hidden="true" />
          </span>
          <span className="truncate">{tool.label}</span>
          <span className="sr-only">已完成</span>
        </span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          className="shrink-0 text-[#9CA3AF] group-data-[state=open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="flex flex-col gap-2 border-t border-[#E8EAEE] px-2 pt-2 pb-2.5">
          <div>
            <dt className="text-[11px] font-medium text-[#596273]">输入</dt>
            <dd className="mt-1 rounded-md bg-[#F6F7F9] px-2 py-1.5 font-mono text-[11px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#202328]">
              {tool.input}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium text-[#596273]">输出</dt>
            <dd className="mt-1 rounded-md bg-[#F6F7F9] px-2 py-1.5 font-mono text-[11px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#202328]">
              {tool.output}
            </dd>
          </div>
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function AgentPanel() {
  const [selectedAgent, setSelectedAgent] =
    useState<SampleAgent>(initialSampleAgent);
  const activity = sampleAgentActivity.filter(
    (entry) => entry.agent.id === selectedAgent.id,
  );

  function selectAgent(id: string) {
    const agent = sampleAgents.find((candidate) => candidate.id === id);
    if (agent !== undefined) {
      setSelectedAgent(agent);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 text-xs">
        <span className="text-[#828282]">
          {runningAgentCount}/{sampleAgents.length} agent running
        </span>
        <Select value={selectedAgent.id} onValueChange={selectAgent}>
          <SelectTrigger
            aria-label="选择 Agent"
            variant="inspector"
            className="h-[27px] min-w-0 justify-end gap-[7px] rounded-xl bg-transparent px-0.5 text-[#5F6068] hover:bg-muted focus-visible:outline-ring [&>svg]:text-[#6F717A]"
          >
            <span
              aria-hidden="true"
              className={
                selectedAgent.status === 'running'
                  ? 'size-1.5 shrink-0 rounded-full bg-[#2563EB]'
                  : 'size-1.5 shrink-0 rounded-full bg-[#AFC3ED]'
              }
            />
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {sampleAgents.map((agent) => (
                <SelectItem key={agent.id} value={agent.id} className="text-xs">
                  {agent.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <ScrollArea
        key={selectedAgent.id}
        label={`${selectedAgent.name} 运行记录`}
      >
        <ol className="flex flex-col gap-2.5 px-2.5 pb-2">
          {activity.map((entry) => {
            switch (entry.kind) {
              case 'prompt':
                return (
                  <li key={entry.id} className="flex justify-end first:pb-1">
                    <p className="flex min-h-6 min-w-0 items-center rounded-full bg-[#23272F] px-3 py-1 text-xs wrap-anywhere text-white">
                      {entry.text}
                    </p>
                  </li>
                );
              case 'tool':
                return (
                  <li key={entry.id}>
                    <AgentToolRow tool={entry} />
                  </li>
                );
              case 'summary':
                return (
                  <li key={entry.id} className="flex flex-col gap-2 px-1 py-2">
                    <p className="flex h-4 items-center gap-1.5 text-xs font-medium text-[#596273]">
                      <span
                        aria-hidden="true"
                        className="size-[7px] shrink-0 rounded-full bg-[#2563EB]"
                      />
                      {entry.agent.name}
                    </p>
                    <p className="text-[12.5px] leading-[1.48] wrap-anywhere whitespace-pre-line text-[#202328]">
                      {entry.text}
                    </p>
                  </li>
                );
            }
          })}
        </ol>
      </ScrollArea>
    </div>
  );
}
