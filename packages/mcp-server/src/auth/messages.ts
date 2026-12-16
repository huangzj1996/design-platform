export interface Report {
  kind: 'progress' | 'result' | 'note' | 'request';
  text: string;
}

interface Inbox {
  isActive(): boolean;
  messages: { text: string }[];
}

/** One coordinator's turn. A worker slot never owns an inbox. */
export class TurnMessages {
  private readonly reports: (Report & { assignmentId: string })[] = [];
  private readonly inboxes = new Map<string, Inbox>();
  constructor(readonly publicText: (text: string) => string) {}

  receive() {
    return { messages: this.reports.splice(0) };
  }

  forward(assignmentIds: string[], text: string) {
    if (new Set(assignmentIds).size !== assignmentIds.length)
      throw new Error('不要重复指定同一次分派');
    // Check the entire delivery before making any of it visible.
    const recipients = assignmentIds.map((id) => {
      const inbox = this.inboxes.get(id);
      if (!inbox?.isActive()) throw new Error('收件分派不存在或已失效');
      return inbox;
    });
    const message = { text: this.publicText(text) };
    for (const inbox of recipients) inbox.messages.push(message);
    return { delivered: assignmentIds };
  }

  open(
    assignmentId: string,
    isActive: () => boolean,
    publicText: (text: string) => string,
  ) {
    const inbox: Inbox = { isActive, messages: [] };
    this.inboxes.set(assignmentId, inbox);
    return {
      report: ({ kind, text }: Report) => {
        this.reports.push({ assignmentId, kind, text: publicText(text) });
        return { accepted: true };
      },
      receive: () => ({ messages: inbox.messages.splice(0) }),
    };
  }

  close(assignmentId: string) {
    this.inboxes.delete(assignmentId);
  }
}
