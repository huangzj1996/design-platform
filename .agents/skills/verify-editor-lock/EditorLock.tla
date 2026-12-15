------------------------------ MODULE EditorLock ------------------------------
EXTENDS Naturals, FiniteSets

\* One backing file, already opened through two routes. A slot is a renderer
\* session, not a file. The probe supplies identity and writer semantics.
CONSTANTS Split, WriterReused, ForeignFinish, Roles, Recheck
Tasks == 1..2
Slot(t) == IF Split THEN t ELSE 1

VARIABLES agents, main, owner, batch, released, lost
vars == <<agents, main, owner, batch, released, lost>>

Init ==
  /\ agents \in Roles
  /\ main = [t \in Tasks |-> "ready"]
  /\ owner = [s \in Tasks |-> 0]
  /\ batch = [t \in Tasks |-> "none"]
  /\ released = {}
  /\ lost = FALSE

Holds(t) == owner[Slot(t)] = t
InFlight(t) == batch[t] \in {"sent", "checking", "approved", "published"}
Effective == {t \in Tasks : main[t] = "active" /\ Holds(t)}

OneEffectiveWriter == Cardinality(Effective) <= 1
NoStalePublish == \A t \in Tasks : batch[t] # "stale"
NoForeignRelease == ~lost
NoPublishAfterRevoke == \A t \in Tasks : batch[t] # "afterRevoke"

MainStep(t, state) ==
  /\ main' = [main EXCEPT ![t] = state]
  /\ UNCHANGED <<agents, owner, batch, released, lost>>

BatchStep(t, state) ==
  /\ batch' = [batch EXCEPT ![t] = state]
  /\ UNCHANGED <<agents, main, owner, released, lost>>

\* McpTasks.begin, TaskBridge.begin. Two requests may both be pending.
BeginMcp(t) ==
  /\ t \notin agents /\ main[t] = "ready"
  /\ MainStep(t, "sent")

\* Revoking a pending request removes starting membership. A begin already
\* sent can still take the lock, but its eventual reply cannot grant access.
Withdraw(t) ==
  /\ t \notin agents /\ main[t] \in {"sent", "binding"}
  /\ MainStep(t, IF main[t] = "sent" THEN "withdrawn" ELSE "unauthorized")

BeginTimeout(t) ==
  /\ t \notin agents
  /\ main[t] \in {"sent", "withdrawn", "binding", "unauthorized"}
  /\ MainStep(t, IF main[t] \in {"sent", "withdrawn"} THEN "late" ELSE "ending")

\* useMcpTasks.acquire -> startEditorTask -> beginWriteTask is synchronous.
\* A queued timeout cleanup for a late begin follows it on the same channel.
Acquire(t) ==
  /\ IF t \in agents THEN main[t] = "ready"
                       ELSE main[t] \in {"sent", "late", "withdrawn"}
  /\ owner[Slot(t)] = 0
  /\ owner' = [owner EXCEPT ![Slot(t)] = t]
  /\ main' = [main EXCEPT ![t] = CASE @ = "late" -> "ending"
                                     [] @ = "withdrawn" -> "unauthorized"
                                     [] OTHER -> "binding"]
  /\ UNCHANGED <<agents, batch, released, lost>>

Busy(t) ==
  /\ IF t \in agents THEN main[t] = "ready"
                       ELSE main[t] \in {"sent", "late", "withdrawn"}
  /\ owner[Slot(t)] # 0
  /\ MainStep(t, "done")

\* Wait for matching sync and the begin reply (or Agent adoption + grant).
\* Sync of a newer binding also evicts the previous binding in this slot.
Activate(t) ==
  /\ main[t] = "binding" /\ Holds(t)
  /\ \A u \in released : Slot(u) # Slot(t) \/ main[u] # "active"
  /\ MainStep(t, "active")

RefuseReply(t) ==
  /\ main[t] = "unauthorized"
  /\ MainStep(t, "ending")

\* McpTasks.submit / authenticated Agent call -> batch-design.
\* The main side may not have learned of a local stop yet.
SendBatch(t) ==
  /\ main[t] = "active" /\ batch[t] = "none"
  /\ BatchStep(t, "sent")

ReceiveBatch(t) ==
  /\ batch[t] = "sent"
  /\ BatchStep(t, IF Holds(t) THEN "checking" ELSE "rejected")

\* Main answers canPublishTask. The answer is in transit, not yet consumed.
CanPublish(t) ==
  /\ batch[t] = "checking"
  /\ BatchStep(t, IF main[t] = "active" THEN "approved" ELSE "rejected")

\* Successful nonempty batch, prepared at the same revision. With two tasks
\* a successor that has already edited would also fail the revision check.
UnchangedRevision(t) ==
  \A u \in Tasks : (u # t /\ Slot(u) = Slot(t) /\ Holds(u)) =>
                       batch[u] \notin {"published", "ack", "afterRevoke"}

\* External writes confirm the live grant synchronously before publication.
\* No asynchronous IPC reply between this check and publishBatch.
Publish(t) ==
  /\ batch[t] = "approved"
  /\ BatchStep(t,
       IF Recheck /\ t \notin agents /\ main[t] # "active" THEN "rejected"
       ELSE IF Holds(t)
       THEN IF main[t] = "revoked" THEN "afterRevoke" ELSE "published"
       ELSE IF WriterReused /\ owner[Slot(t)] # 0 /\ UnchangedRevision(t)
            THEN "stale" ELSE "rejected")

BatchReply(t) ==
  /\ batch[t] = "published"
  /\ BatchStep(t, "ack")

\* Client end, Agent completion/failure, 5 min idle and 15 s IPC timeout
\* all invalidate the main side before delivery of cleanup to the renderer.
EndTask(t) ==
  /\ main[t] = "active"
  /\ MainStep(t, "ending")

IdleTimeout(t) ==
  /\ main[t] = "active" /\ (t \in agents \/ ~InFlight(t))
  /\ MainStep(t, "ending")

BatchTimeout(t) ==
  /\ main[t] = "active" /\ InFlight(t)
  /\ MainStep(t, "ending")

Revoke(t) ==
  /\ t \notin agents /\ main[t] = "active"
  /\ MainStep(t, "revoked")

\* stopWriteTask clears historyGroup before onFinish/abort. A local cancel
\* does not wait for stopAgent or sync. The old owner can remain in main.
Release(t) ==
  /\ Holds(t)
  /\ owner' = [owner EXCEPT ![Slot(t)] = 0]
  /\ released' = released \cup {t}
  /\ UNCHANGED <<agents, batch, main, lost>>

Cancel(t) == Release(t)

DeliverEnd(t) ==
  /\ main[t] \in {"ending", "revoked"}
  /\ IF Holds(t) THEN Release(t) ELSE MainStep(t, "done")

SyncStopped(t) ==
  /\ t \in released /\ main[t] \notin {"ready", "done"}
  /\ MainStep(t, "done")

\* Defensive contract for a retained complete/stop callback. This is a
\* separate guard from taskId filtering of delayed IPC in useMcpTasks.
OldFinish(t) ==
  /\ t \in released /\ owner[Slot(t)] # 0
  /\ owner' = IF ForeignFinish THEN [owner EXCEPT ![Slot(t)] = 0] ELSE owner
  /\ lost' = (lost \/ owner'[Slot(t)] # owner[Slot(t)])
  /\ released' = IF owner'[Slot(t)] = 0 THEN released \cup {owner[Slot(t)]}
                 ELSE released
  /\ UNCHANGED <<agents, main, batch>>

Done == /\ \A t \in Tasks : main[t] = "done"
        /\ UNCHANGED vars

Next ==
  \/ \E t \in Tasks : BeginMcp(t)
  \/ \E t \in Tasks : Withdraw(t)
  \/ \E t \in Tasks : BeginTimeout(t)
  \/ \E t \in Tasks : Acquire(t)
  \/ \E t \in Tasks : Busy(t)
  \/ \E t \in Tasks : Activate(t)
  \/ \E t \in Tasks : RefuseReply(t)
  \/ \E t \in Tasks : SendBatch(t)
  \/ \E t \in Tasks : ReceiveBatch(t)
  \/ \E t \in Tasks : CanPublish(t)
  \/ \E t \in Tasks : Publish(t)
  \/ \E t \in Tasks : BatchReply(t)
  \/ \E t \in Tasks : EndTask(t)
  \/ \E t \in Tasks : IdleTimeout(t)
  \/ \E t \in Tasks : BatchTimeout(t)
  \/ \E t \in Tasks : Revoke(t)
  \/ \E t \in Tasks : Cancel(t)
  \/ \E t \in Tasks : DeliverEnd(t)
  \/ \E t \in Tasks : SyncStopped(t)
  \/ \E t \in Tasks : OldFinish(t)
  \/ Done
=============================================================================
