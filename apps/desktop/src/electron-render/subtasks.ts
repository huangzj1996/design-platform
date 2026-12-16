import type {
  AttemptEvent,
  MessageEvent,
  ToolEvent,
  SubtaskEvent,
  Turn,
} from '../electron-preload/conversations';

export type Attempt = AttemptEvent & {
  events: (MessageEvent | ToolEvent)[];
  workerNumber: number;
};
type Subtask = {
  subtaskId: string;
  text: string;
  status: AttemptEvent['status'] | SubtaskEvent['status'];
  attempts: Attempt[];
};

/** A turn owns logical jobs. Only an assignment owns a worker's replies and calls. */
export function subtasksOf(turn: Turn) {
  const jobs = new Map<string, Subtask>();
  const attempts = new Map<string, Attempt>();
  const workers = new Map<string, number>();
  for (const event of turn.events) {
    if (event.type !== 'attempt' && event.type !== 'subtask') {
      if (event.assignmentId)
        attempts.get(event.assignmentId)?.events.push(event);
      continue;
    }
    const { subtaskId, text, status } = event;
    const job: Subtask = jobs.get(subtaskId) ?? {
      subtaskId,
      text,
      status,
      attempts: [],
    };
    jobs.set(subtaskId, job);
    if (event.type === 'subtask') {
      job.status = status;
      continue;
    }
    const attempt = attempts.get(event.assignmentId);
    if (attempt) {
      if (attempt.status !== 'running') continue;
      Object.assign(attempt, event);
    } else {
      const workerNumber = workers.get(event.workerId) ?? workers.size + 1;
      workers.set(event.workerId, workerNumber);
      const next: Attempt = {
        ...event,
        events: [],
        workerNumber,
      };
      attempts.set(event.assignmentId, next);
      job.attempts.push(next);
    }
    job.status = job.attempts.at(-1)!.status;
  }
  for (const job of jobs.values()) {
    const stopped = turn.status === 'interrupted' ? 'interrupted' : 'stopped';
    if (
      turn.status !== 'running' &&
      ['running', 'queued', 'paused', 'retrying'].includes(job.status)
    )
      job.status = stopped;
    for (const attempt of job.attempts) {
      if (turn.status !== 'running' && attempt.status === 'running') {
        attempt.status = stopped;
        if (turn.endedAt !== undefined)
          attempt.durationMs = Math.max(0, turn.endedAt - attempt.startedAt);
      }
      if (attempt.status !== 'running') {
        attempt.events = attempt.events.map((event) =>
          event.type === 'tool' && event.status === 'running'
            ? { ...event, status: 'interrupted' }
            : event,
        );
      }
    }
  }
  return [...jobs.values()];
}
