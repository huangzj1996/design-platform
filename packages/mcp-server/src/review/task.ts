import type { DesignDocument } from '@design-ai/design-schema';
import {
  designOperationFailure,
  retainedRanks,
  type AssignmentScope,
  type RepairScope,
} from '@design-ai/design-tools';
import { findElementLocation, findElementParent } from '@design-ai/editor-core';
import type { Delegation, ResumeTask } from '../tools/collaboration';
import { checkPageSpace, pageBatch, type PageFrame } from '../tools/page-frame';
import { TaskBatches } from '../tasks/batches';
import type { AgentTask, AgentGrant, IssueWorker } from '../auth/agents';
import type { Checkpoint, ReviewIssue } from '../tools/review';
import { documentVersion } from '../tools/version';
import { reviewIntent, repairLimit } from './intent';
import { ReviewEvidence } from './evidence';
import { affected, related, reviewScene, subtree, type Scene } from './scene';

type Inspection = {
  scene: Scene;
  initial: Scene;
  pending: Set<string>;
  evidence: ReviewEvidence;
  revision: number;
  round: number;
  writable: boolean;
  automatic: boolean;
  limit?: Set<string>;
};
type Phase =
  | { kind: 'design' }
  | ({ kind: 'checking' } & Inspection)
  | ({
      kind: 'repair';
      permission: RepairScope;
      problems: ReviewIssue[];
      moved: Set<string>;
      delegated: boolean;
    } & Inspection)
  | { kind: 'done'; report: string };

function label(scene: Scene, id: string) {
  return scene.nodes.get(id)?.element.name || id;
}

function assignmentTargets({
  elementIds = [],
  frameIds = [],
  moveId,
}: Delegation['scope']) {
  return [...elementIds, ...frameIds, ...(moveId ? [moveId] : [])];
}

function missing(state: Inspection, id: string) {
  const node = state.scene.nodes.get(id);
  return node
    ? state.evidence.missing(id, node.evidenceBounds ?? node.bounds)
    : '对象不存在或不可见';
}

function authorize(
  state: Inspection,
  issue: ReviewIssue,
  uncertain: Set<string>,
) {
  const { elementId, targets, relatedIds = [], reason } = issue;
  if (!state.pending.has(elementId)) return '问题不在待查范围';
  if (!targets?.length) return '需列出具体修复对象';
  for (const id of new Set([elementId, ...relatedIds, ...targets])) {
    if (uncertain.has(id)) return id + ' 尚未核实';
    const lack = missing(state, id);
    if (lack) return id + ' ' + lack;
    if (!related(state.scene, state.initial, elementId, id))
      return '缺少布局关联 ' + id;
  }
  for (const id of targets) {
    if (state.limit && !state.limit.has(id)) return '超出设计者限定范围 ' + id;
    if (id !== elementId && !reason) return '缺少修改关联元素的原因 ' + id;
  }
}

function affectsLayout(operations: unknown[]) {
  return operations.some((op) => {
    if (
      !op ||
      typeof op !== 'object' ||
      !('type' in op) ||
      op.type !== 'update'
    )
      return true;
    const keys =
      'properties' in op && op.properties ? Object.keys(op.properties) : [];
    if ('unset' in op && Array.isArray(op.unset)) keys.push(...op.unset);
    return keys.some(
      (key) => !['cornerRadius', 'name', 'context', 'fill'].includes(key),
    );
  });
}

export class TaskReview {
  private readonly claims = new Map<string, Set<string>>();
  private phase: Phase = { kind: 'design' };
  private readonly pages = new TaskBatches();
  private pendingFrames = 0;
  private delegated = false;
  private queue = Promise.resolve();
  private readonly intent: ReturnType<typeof reviewIntent>;
  private needsCheck = false;
  private readonly attempts = new Set<string>();
  private readonly modified = new Map<string, Set<string>>();
  private readonly outstanding = new Set<string>();

  constructor(
    private task: AgentTask,
    private active: () => boolean,
  ) {
    this.intent = reviewIntent(task.review?.prompt ?? '');
    this.needsCheck = this.intent.needsCheck;
  }

  private serialize<T>(operation: () => Promise<T>) {
    const request = this.queue.then(() => {
      if (!this.active()) throw new Error('TASK_INACTIVE');
      return operation();
    });
    this.queue = request.then(
      () => undefined,
      () => undefined,
    );
    return request;
  }

  get evidence() {
    return this.phase.kind === 'checking' ? this.phase.evidence : undefined;
  }

  get readOnly() {
    return this.intent.readOnly;
  }

  get repairing() {
    return this.phase.kind === 'repair';
  }

  pendingIds() {
    if (this.phase.kind !== 'checking') throw new Error('请先开始检查或复查');
    return [...this.phase.pending];
  }

  settled() {
    return this.queue;
  }

  get canFrame() {
    return (
      this.phase.kind === 'design' &&
      !this.readOnly &&
      !this.intent.repairOnly &&
      !this.delegated
    );
  }

  createPageFrame(plan: PageFrame) {
    this.pendingFrames++;
    const request = this.serialize(async () => {
      // Discovery can precede a concurrent delegation or checkpoint.
      const { document, revision } = await this.task.read();
      if (!this.active()) throw new Error('TASK_INACTIVE');
      if (!this.canFrame) {
        return designOperationFailure(revision, {
          code: 'OUT_OF_EDIT_SCOPE',
          message: '已结束建框，请将调整分派给协作者',
        });
      }
      const batch = pageBatch(plan);
      const result = await this.pages.submit(
        {
          ...this.task.session,
          revision,
          submit: async (operations) =>
            checkPageSpace(document, revision, batch) ??
            this.task.session.submit(operations),
        },
        batch,
      );
      if (result.success) this.needsCheck = true;
      return result;
    });
    return request.finally(() => {
      this.pendingFrames--;
    });
  }

  reserve(scope: AssignmentScope) {
    this.claims.set(
      scope.assignmentId,
      new Set([...(scope.elementIds ?? []), ...(scope.frameIds ?? [])]),
    );
  }

  release(assignmentId: string) {
    this.claims.delete(assignmentId);
  }

  private disjoint(
    document: DesignDocument,
    scope: Delegation['scope'],
    assignmentId?: string,
  ) {
    if (!this.claims.size) return true;
    // Ancestors also conflict: an explicit frame edit may change the layout
    // of another worker's region, even when it cannot edit that region.
    const occupied = new Set<string>();
    for (const [key, ids] of this.claims) {
      if (assignmentId && key !== assignmentId) continue;
      for (const id of ids) occupied.add(id);
    }
    const targets = new Set([
      ...(scope.elementIds ?? []),
      ...(scope.frameIds ?? []),
    ]);
    const pending = [
      { children: document.children, claimed: false, requested: false },
    ];
    for (let group = pending.pop(); group; group = pending.pop()) {
      for (const element of group.children) {
        const claimed = group.claimed || occupied.has(element.id);
        const requested = group.requested || targets.has(element.id);
        if (claimed && requested) return false;
        if (element.type === 'frame' && element.children)
          pending.push({ children: element.children, claimed, requested });
      }
    }
    return true;
  }

  private async scopeAvailable(
    scope: Delegation['scope'],
    against?: { assignmentId?: string; revision?: number },
  ) {
    if (this.readOnly || !['design', 'repair'].includes(this.phase.kind))
      throw new Error('当前阶段不能分派');
    if (this.phase.kind === 'design' && this.intent.repairOnly)
      throw new Error('请先检查现有内容，取得修复许可后再分派');
    if (this.phase.kind === 'repair') {
      const approved = new Set(this.phase.permission.elementIds);
      const targets = assignmentTargets(scope);
      if (!targets.length || targets.some((id) => !approved.has(id)))
        throw new Error('本轮只能分派 approvedIds 中的修复对象');
    }
    if (
      !scope.elementIds?.length &&
      !scope.frameIds?.length &&
      !scope.insertAtRoot
    )
      throw new Error('请指定子任务编辑范围');
    const { document, revision } = await this.task.read();
    if (!this.active()) throw new Error('TASK_INACTIVE');
    if (against?.revision !== undefined && revision !== against.revision)
      throw new Error('稿件已更新，请重新读取并确认剩余工作的范围');
    for (const id of scope.elementIds ?? []) {
      if (!findElementLocation(document, id)) throw new Error('目标元素不存在');
    }
    for (const id of scope.frameIds ?? []) {
      if (findElementLocation(document, id)?.element.type !== 'frame')
        throw new Error('请指定有效的区域画框');
    }
    if (scope.moveId) {
      const { frameIds, elementIds, insertAtRoot, moveId } = scope;
      if (
        frameIds?.length !== 2 ||
        frameIds[0] === frameIds[1] ||
        elementIds?.length ||
        insertAtRoot ||
        findElementParent(document, moveId)?.id !== frameIds[0]
      )
        throw new Error('请指定移动对象及其当前父画框、目标画框');
    }
    return this.disjoint(document, scope, against?.assignmentId);
  }

  async pause(assignmentId: string, scope: Delegation['scope']) {
    // Do not queue revocation behind a batch awaiting publication.
    const { collaboration } = this.task;
    if (!collaboration || this.phase.kind !== 'design' || !this.active())
      throw new Error('只能在绘制时协调跨区操作');
    if (await this.scopeAvailable(scope, { assignmentId }))
      throw new Error('本次分派与跨区操作没有范围冲突');
    return collaboration.pause(assignmentId);
  }

  delegate(input: Delegation | ResumeTask, issue: IssueWorker) {
    const phase = this.phase;
    return this.serialize(async () => {
      const { collaboration } = this.task;
      if (!collaboration || this.phase !== phase)
        throw new Error('当前阶段不能分派');
      const { scope } = input;
      const revision = 'revision' in input ? input.revision : undefined;
      if (!(await this.scopeAvailable(scope, { revision })))
        throw new Error('子任务编辑范围冲突，请等待相关协作者完成');
      // A deleted element's ID can be allocated again while the job waits.
      const identity = this.task.review?.identity;
      const targets = assignmentTargets(scope);
      const expected = targets.map((id) => identity?.(id));
      const ticket = collaboration.delegate(input, issue, (start) =>
        this.serialize(async () => {
          // Two queued jobs may overlap. Keep the later one waiting while
          // the earlier claim is active and try other independent jobs.
          if (!(await this.scopeAvailable(scope))) return;
          if (
            this.phase !== phase ||
            targets.some((id, index) => identity?.(id) !== expected[index])
          )
            throw new Error('子任务编辑范围已失效');
          start(issue);
        }),
      );
      this.delegated = true;
      if (phase.kind === 'repair') phase.delegated = true;
      return ticket;
    });
  }

  submit(
    operations: unknown[],
    worker?: Extract<AgentGrant, { role: 'worker' }>,
  ) {
    return this.serialize(async () => {
      if (worker && !worker.isActive()) throw new Error('TASK_INACTIVE');
      const state = this.phase;
      if (
        this.intent.readOnly ||
        (state.kind !== 'design' && state.kind !== 'repair')
      ) {
        const { revision } = await this.task.read();
        return designOperationFailure(revision, {
          code: 'OUT_OF_EDIT_SCOPE',
          message: '本阶段只允许读取，不能提交设计修改',
        });
      }
      const permission = state.kind === 'repair' ? state.permission : undefined;
      if (worker?.handoff) {
        const { revision } = await this.task.read();
        if (!worker.isActive()) throw new Error('TASK_INACTIVE');
        if (worker.handoff.check() !== revision)
          return designOperationFailure(revision, {
            code: 'STALE_REVISION',
            message: '稿件已更新，请重新读取最新范围后再提交',
          });
      }
      const { addedRoots, movedIds, ...result } =
        await this.task.session.submit(operations, permission, worker?.scope);
      if (result.success) {
        if (worker) worker.handoff = undefined;
        if (worker && addedRoots) {
          const ids = this.claims.get(worker.scope.assignmentId);
          for (const id of addedRoots) ids?.add(id);
        }
        if (permission) permission.revision = result.revision;
        if (state.kind === 'repair' && movedIds)
          for (const id of movedIds) state.moved.add(id);
        if (affectsLayout(operations)) this.needsCheck = true;
      }
      return result;
    });
  }

  private requireCompletion() {
    if (this.task.collaboration && !this.task.collaboration.allCompleted())
      throw new Error(
        '子任务尚未全部成功提交，请核对结果。最终失败时跳过检查并报告缺项',
      );
  }

  checkpoint(input: Checkpoint) {
    // Never let an early checkpoint wait behind an unacknowledged batch.
    if (this.pendingFrames) throw new Error('请等待建框提交结果');
    this.requireCompletion();
    return this.serialize(async () => {
      const { action, round } = input;
      // A delegation already queued at admission may now have started.
      this.requireCompletion();
      const state = this.phase;
      if (
        state.kind === 'done' ||
        (state.kind === 'design') !== (action === 'start') ||
        (state.kind !== 'design' && state.round !== round)
      )
        throw new Error('检查阶段或轮次已失效');
      const { document, revision } = await this.task.read();
      if (!this.active()) throw new Error('TASK_INACTIVE');
      if (state.kind === 'design') return this.start(input, document, revision);
      if (state.kind === 'repair') {
        if (action !== 'recheck') throw new Error('必须先进入只读复查');
        if (this.task.collaboration && !state.delegated)
          throw new Error('请先分派并完成本轮获准的修复任务');
        return this.recheck(state, document, revision);
      }
      if (state.evidence.version !== documentVersion(document, revision))
        throw new Error('检查证据版本已失效');
      if (action === 'repair') return this.repair(state, input);
      if (action !== 'finish' || !input.conclusion)
        throw new Error('请提交检查结论');
      return this.finish(state, input, input.conclusion);
    });
  }

  private start(input: Checkpoint, document: DesignDocument, revision: number) {
    const context = this.task.review;
    const identity = context?.identity ?? (() => undefined);
    const scene = reviewScene(document, identity);
    const initial = context ? reviewScene(context.initial, identity) : scene;
    const { scope = 'conversation', elementIds } = input;
    if ((scope === 'elements') !== !!elementIds)
      throw new Error('请指定检查子树根');
    const cache = context?.cache;
    const ids = new Set<string>();
    if (scope === 'document') for (const id of scene.nodes.keys()) ids.add(id);
    else if (elementIds)
      for (const id of subtree(scene, elementIds)) ids.add(id);
    else {
      for (const id of context?.origins() ?? [])
        if (scene.nodes.has(id)) ids.add(id);
      if (context) {
        for (const id of affected(scene, initial)) ids.add(id);
        for (const [id, value] of context.cache)
          if (
            !this.intent.originsOnly &&
            value.automatic &&
            !value.verified &&
            identity(id) === value.identity &&
            scene.nodes.has(id)
          )
            ids.add(id);
      }
    }
    const pending = new Set<string>();
    const reusedIds: string[] = [];
    for (const id of scene.nodes.keys()) {
      if (!ids.has(id)) continue;
      if (
        !input.full &&
        identity(id) &&
        !scene.volatile.has(id) &&
        cache?.get(id)?.verified === scene.fingerprints.get(id)
      )
        reusedIds.push(id);
      else pending.add(id);
    }
    const limit = repairLimit(scene, this.intent.limitedTo, input.restrictTo);
    return this.check(
      {
        scene,
        initial,
        pending,
        round: 0,
        revision,
        limit,
        automatic: scope === 'conversation',
        writable: !this.intent.readOnly && input.mode === 'repair',
        evidence: new ReviewEvidence(documentVersion(document, revision)),
      },
      reusedIds,
    );
  }

  private check(state: Inspection, reusedIds: string[]) {
    state.pending = new Set(
      [...state.scene.nodes.keys()].filter((id) => state.pending.has(id)),
    );
    this.phase = { ...state, kind: 'checking' };
    const context = this.task.review;
    for (const id of state.pending) {
      const identity = context?.identity(id);
      if (context && identity)
        context.cache.set(id, { identity, automatic: state.automatic });
    }
    return {
      phase: state.round ? 'recheck' : 'check',
      round: state.round,
      revision: state.revision,
      version: state.evidence.version,
      pendingIds: [...state.pending],
      reusedIds,
      mayRepair: state.writable && state.round < 3,
      remaining: state.writable ? 3 - state.round : 0,
    };
  }

  private repair(
    state: Inspection,
    { issues = [], unverifiedIds }: Checkpoint,
  ) {
    if (!state.writable || state.round >= 3)
      throw new Error('只读检查或已达到三轮修复上限');
    const approved = new Set<string>();
    const uncertain = new Set(unverifiedIds);
    const problems: ReviewIssue[] = [];
    const rejected = [];
    for (const issue of issues) {
      const reason = authorize(state, issue, uncertain);
      if (reason) {
        rejected.push({ elementId: issue.elementId, reason });
        continue;
      }
      const attempt = JSON.stringify([
        issue.elementId,
        state.scene.fingerprints.get(issue.elementId),
        [...new Set(issue.targets)]
          .sort()
          .map((id) => state.scene.fingerprints.get(id)),
      ]);
      if (this.attempts.has(attempt)) {
        rejected.push({
          elementId: issue.elementId,
          reason: '此前修复未改善或相同问题反复出现',
        });
        continue;
      }
      this.attempts.add(attempt);
      for (const id of issue.targets!) approved.add(id);
      problems.push(issue);
    }
    if (!approved.size)
      throw new Error(
        rejected.map((item) => item.reason).join('，') || '缺少待修复问题',
      );
    const permission = {
      round: state.round + 1,
      revision: state.revision,
      elementIds: [...approved],
    };
    this.phase = {
      ...state,
      kind: 'repair',
      delegated: false,
      moved: new Set(),
      round: state.round + 1,
      permission,
      problems,
    };
    for (const issue of rejected)
      if (state.pending.has(issue.elementId))
        this.outstanding.add(issue.elementId);
    return {
      phase: 'repair',
      round: state.round + 1,
      approvedIds: permission.elementIds,
      rejected,
      remaining: 2 - state.round,
    };
  }

  private recheck(
    state: Extract<Phase, { kind: 'repair' }>,
    document: DesignDocument,
    revision: number,
  ) {
    const scene = reviewScene(
      document,
      this.task.review?.identity ?? (() => undefined),
    );
    const pending = new Set(affected(scene, state.scene));
    for (const id of state.pending) if (scene.nodes.has(id)) pending.add(id);
    for (const id of state.permission.elementIds)
      if (scene.nodes.has(id)) pending.add(id);
    const before = retainedRanks(state.scene.nodes, scene.nodes);
    const after = retainedRanks(scene.nodes, state.scene.nodes);
    for (const issue of state.problems) {
      // A changed neighbor invalidates cached evidence, but it does not
      // prove the approved target itself was edited.
      const changed = issue.targets!.some(
        (id) =>
          state.scene.direct.get(id) !== scene.direct.get(id) ||
          (state.moved.has(id) && before.get(id) !== after.get(id)),
      );
      if (changed) {
        const dependencies =
          this.modified.get(issue.elementId) ?? new Set<string>();
        for (const id of [...issue.targets!, ...(issue.relatedIds ?? [])])
          if (scene.nodes.has(id)) dependencies.add(id);
        this.modified.set(issue.elementId, dependencies);
        this.outstanding.delete(issue.elementId);
      } else this.outstanding.add(issue.elementId);
    }
    return this.check(
      {
        scene,
        initial: state.initial,
        pending,
        revision,
        round: state.round,
        writable: state.writable,
        limit: state.limit,
        automatic: state.automatic,
        evidence: new ReviewEvidence(documentVersion(document, revision)),
      },
      [],
    );
  }

  private finish(state: Inspection, input: Checkpoint, conclusion: string) {
    const { scene, pending } = state;
    const unverified = [];
    const issues = input.issues ?? [];
    for (const issue of issues) {
      if (!pending.has(issue.elementId)) throw new Error('问题不在待查范围');
      this.outstanding.add(issue.elementId);
    }
    const uncertain = new Set(input.unverifiedIds);
    for (const [id, dependencies] of this.modified) {
      if (
        [...dependencies].some(
          (target) => missing(state, target) || uncertain.has(target),
        )
      )
        uncertain.add(id);
    }
    for (const { elementId, relatedIds } of issues) {
      if (relatedIds?.some((id) => missing(state, id) || uncertain.has(id)))
        uncertain.add(elementId);
    }
    const verifiedIds = [];
    for (const id of pending) {
      const reason =
        missing(state, id) ??
        (uncertain.has(id) ? '设计意图或资源尚未确认' : undefined);
      if (reason)
        unverified.push({ elementId: id, name: label(scene, id), reason });
      else {
        verifiedIds.push(id);
        const cached = this.task.review?.cache.get(id);
        if (cached && !this.outstanding.has(id))
          cached.verified = scene.fingerprints.get(id);
      }
    }
    const repairedIds = verifiedIds.filter(
      (id) => this.modified.has(id) && !this.outstanding.has(id),
    );
    const verified = new Set(verifiedIds);
    const confirmed = issues.filter((i) => verified.has(i.elementId));
    const unresolved = verifiedIds.filter(
      (id) =>
        this.outstanding.has(id) && !confirmed.some((i) => i.elementId === id),
    );
    const lines = [
      '视觉检查已核实 ' +
        verifiedIds.length +
        ' 项，修复 ' +
        state.round +
        ' 轮。',
      ...confirmed.map(
        (i) =>
          label(scene, i.elementId) +
          ' ' +
          i.problem +
          '。' +
          i.evidence +
          '。建议' +
          i.suggestion,
      ),
      ...unverified.slice(0, 8).map((x) => x.name + ' 未核实，' + x.reason),
    ];
    if (unverified.length > 8)
      lines.push('共 ' + unverified.length + ' 项未核实，详见检查记录。');
    if (this.modified.size)
      lines.push('已提交修复，复查确认 ' + repairedIds.length + ' 项。');
    if (unresolved.length)
      lines.push(
        '尚未确认修复：' + unresolved.map((id) => label(scene, id)).join('、'),
      );
    const complete = !unverified.length && !unresolved.length;
    if (complete) lines.push(conclusion);
    this.phase = { kind: 'done', report: lines.join('\n') };
    return {
      phase: 'done',
      round: state.round,
      verifiedIds,
      repairedIds,
      unverified,
      issues: confirmed,
      conclusion: complete ? conclusion : this.phase.report,
    };
  }

  rememberUnfinished(document: DesignDocument) {
    const context = this.task.review;
    if (!context || this.phase.kind === 'done') return;
    const scene = reviewScene(document, context.identity);
    const initial =
      this.phase.kind === 'design'
        ? reviewScene(context.initial, context.identity)
        : this.phase.initial;
    for (const id of affected(scene, initial)) {
      const identity = context.identity(id);
      if (identity) context.cache.set(id, { identity, automatic: true });
    }
  }

  report() {
    const state = this.phase;
    if (state.kind === 'done') return state.report;
    if (state.kind === 'design')
      return this.needsCheck
        ? '视觉检查未完成，尚未核实布局和截图。'
        : undefined;
    return (
      (state.round ? '修复效果尚未核实。' : '视觉检查未完成。') +
      '待核实对象 ' +
      [...state.pending]
        .slice(0, 8)
        .map((id) => label(state.scene, id))
        .join('、')
    );
  }
}
