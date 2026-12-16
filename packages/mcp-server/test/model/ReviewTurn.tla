------------------------------ MODULE ReviewTurn ------------------------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANT ConfirmBeforePublish
VARIABLES owners, grant, mode, phase, round, evidence, attempts, permit,
          request, commits, doc, releasedDoc, undo, redo, drawing, repairs

delegated == drawing # "none"
review == <<phase, round, evidence, attempts, permit, drawing, repairs>>
jobs == IF phase = "repair" THEN repairs ELSE drawing
EvidenceKinds == {"layout", "scene"}
verified == evidence = EvidenceKinds
history == <<releasedDoc, undo, redo>>
vars == <<owners, grant, mode, review, request, commits, doc, history>>
Idle == [op |-> "idle", expected |-> 0]
pending == request.op

\* One active conversation turn. The successor may be another task or a user.
Init ==
  /\ owners = {"turn"} /\ grant = TRUE
  /\ mode \in {"only", "check", "repair", "repairOnly"}
  /\ phase = "design" /\ round = 0 /\ permit = 0
  /\ drawing = "none" /\ repairs = "none"
  /\ evidence = {} /\ attempts = {}
  /\ request = Idle /\ commits = 0
  /\ doc = 0 /\ releasedDoc = 0 /\ undo = <<>> /\ redo = <<>>

Active == "turn" \in owners /\ grant

\* TaskReview.serialize processes one request at a time. An approved batch
\* awaits IPC delivery. A checkpoint awaits the result of task.read().
\* "tracked" denotes one arbitrary batchId. All other IDs are fresh.
Batches == {"tracked", "fresh", "mixed", "frame", "outsideAssignment"}
RoundActions == {"repair", "recheck", "finish", "confirm"}
Allowed(op) ==
  CASE op = "start" -> phase = "design" /\ drawing \in {"none", "completed"}
    [] op = "frame" -> mode \in {"check", "repair"} /\ phase = "design" /\ ~delegated
    [] op = "repair" -> phase = "checking" /\ mode \in {"repair", "repairOnly"} /\ round < 3
                          /\ verified /\ doc \notin attempts
    [] op = "recheck" -> phase = "repair" /\ repairs = "completed"
    [] op = "confirm" -> phase = "checking" /\ verified
    [] op = "finish" -> phase = "checking"
    [] OTHER -> /\ mode # "only"
                /\ jobs \in {"running", "rejected"} /\ op # "outsideAssignment"
                /\ (phase = "design" \/ (phase = "repair" /\ permit = round /\ op # "mixed"))
                /\ (op # "tracked" \/ commits = 0)

Request ==
  /\ Active /\ pending = "idle"
  /\ \E op \in Batches \cup {"start"} \cup RoundActions :
       /\ Allowed(op)
       /\ \E expected \in 0..3 :
            /\ expected = round
            /\ request' = [op |-> op, expected |-> expected]
  /\ UNCHANGED <<owners, grant, mode, review, commits, doc, history>>

SetJobs(next) ==
  /\ drawing' = IF phase = "design" THEN next ELSE drawing
  /\ repairs' = IF phase = "repair" THEN next ELSE repairs

\* First successful drawing delegation permanently closes the page-frame tool.
Delegate ==
  /\ Active /\ pending = "idle" /\ mode # "only"
  /\ mode = "repairOnly" => phase = "repair"
  /\ phase \in {"design", "repair"} /\ jobs \in {"none", "completed"}
  /\ SetJobs("running")
  /\ UNCHANGED <<owners, grant, mode, phase, round, evidence, attempts, permit,
                 request, commits, doc, history>>

\* Aggregate outstanding drawing or repair work. Waiting covers a queued, paused or
\* retryable task even when all slots are free. Settling awaits an IPC reply.
Progress ==
  /\ Active /\ pending = "idle" /\ phase \in {"design", "repair"}
  /\ jobs \in {"running", "settling", "waiting", "rejected"}
  /\ \E next \in (CASE jobs = "waiting" -> {"running", "failed"}
                    [] jobs = "rejected" -> {"waiting", "failed"}
                    [] OTHER -> {"running", "waiting", "completed", "failed"}) : SetJobs(next)
  /\ UNCHANGED <<owners, grant, mode, phase, round, evidence, attempts, permit,
                 request, commits, doc, history>>

GatherEvidence ==
  /\ Active /\ phase = "checking" /\ ~verified
  /\ \E kind \in EvidenceKinds \ evidence : evidence' = evidence \cup {kind}
  /\ UNCHANGED <<owners, grant, mode, phase, round, attempts, permit, drawing, repairs,
                 request, commits, doc, history>>

Checkpoint ==
  /\ Active /\ pending \in ({"start"} \cup RoundActions)
  /\ request' = Idle /\ evidence' = {} /\ repairs' = "none"
  /\ CASE pending = "repair" ->
            /\ phase' = "repair" /\ round' = round + 1
            /\ permit' = round' /\ attempts' = attempts \cup {doc}
       [] OTHER ->
            /\ phase' = IF pending \in {"finish", "confirm"} THEN "done" ELSE "checking"
            /\ permit' = 0 /\ UNCHANGED <<round, attempts>>
  /\ UNCHANGED <<owners, grant, mode, commits, doc, history, drawing>>

\* Deliver a previously approved batch. The renderer still owns the lock
\* between main-process revocation and delivery of the task outcome.
Publish ==
  /\ pending \in Batches /\ "turn" \in owners
  /\ ~ConfirmBeforePublish \/ grant
  /\ doc' = (doc + 1) % 4
  /\ commits' = IF pending = "tracked" THEN commits + 1 ELSE commits
  /\ request' = Idle
  /\ SetJobs(IF pending = "frame" THEN jobs ELSE "settling")
  /\ UNCHANGED <<owners, grant, mode, phase, round, evidence, attempts, permit, history>>

\* Without a corrected submission, a rejected batch cannot be converted into
\* success by process exit. A retry or handoff starts a fresh assignment.
Reject ==
  /\ Active /\ pending \in (Batches \ {"frame"})
  /\ request' = Idle /\ SetJobs("rejected")
  /\ UNCHANGED <<owners, grant, mode, phase, round, evidence, attempts, permit,
                 commits, doc, history>>

DropLateReply ==
  /\ ~Active /\ pending # "idle"
  /\ request' = Idle
  /\ UNCHANGED <<owners, grant, mode, review, commits, doc, history>>

Revoke ==
  /\ Active /\ grant' = FALSE
  /\ UNCHANGED <<owners, mode, review, request, commits, doc, history>>

\* Local stop releases immediately. Failure or expiry can revoke first.
Release ==
  /\ "turn" \in owners
  /\ owners' = {} /\ grant' = FALSE
  /\ releasedDoc' = doc
  /\ undo' = IF doc # 0 THEN Append(undo, 0) ELSE undo
  /\ UNCHANGED <<mode, review, request, commits, doc, redo>>

TakeOver ==
  /\ owners = {}
  /\ owners' = owners \cup {"successor"} /\ doc' = 4
  /\ UNCHANGED <<grant, mode, review, request, commits, history>>

Undo ==
  /\ owners = {} /\ undo # <<>>
  /\ doc' = Head(undo) /\ undo' = Tail(undo) /\ redo' = <<doc>>
  /\ UNCHANGED <<owners, grant, mode, review, request, commits, releasedDoc>>

Redo ==
  /\ owners = {} /\ redo # <<>>
  /\ doc' = Head(redo) /\ redo' = Tail(redo) /\ undo' = <<doc>>
  /\ UNCHANGED <<owners, grant, mode, review, request, commits, releasedDoc>>

Next ==
  \/ Request \/ Delegate \/ Progress \/ GatherEvidence \/ Checkpoint \/ Publish \/ DropLateReply
  \/ Reject \/ Revoke \/ Release \/ TakeOver \/ Undo \/ Redo
  \/ ("successor" \in owners /\ pending = "idle" /\ UNCHANGED vars)

Cleanup == ~grant /\ Release
Spec == Init /\ [][Next]_vars /\ WF_vars(Cleanup)

OneWriter == Cardinality(owners) <= 1
OneCommitPerId == commits <= 1
PhaseSafety ==
  /\ round = Cardinality(attempts) /\ round <= 3
  /\ IF phase = "repair" THEN permit = round /\ round > 0 ELSE permit = 0
  /\ (mode \notin {"repair", "repairOnly"} => round = 0)
  /\ (mode = "repairOnly" => drawing = "none")
  /\ (phase = "design" => round = 0)
  /\ (phase # "design" => drawing \in {"none", "completed"})
  /\ (phase # "repair" => repairs = "none")
  /\ (evidence # {} => phase = "checking")

OneUndoGroup ==
  /\ ("turn" \in owners => undo = <<>> /\ redo = <<>>)
  /\ (owners = {} =>
        undo \o <<doc>> \o redo =
          (IF releasedDoc = 0 THEN <<0>> ELSE <<0, releasedDoc>>))

AuthorizedWrites ==
  [][("turn" \in owners /\ doc # doc') =>
       /\ grant /\ mode # "only" /\ pending \in Batches
       /\ (phase = "design" \/ (phase = "repair" /\ pending # "mixed"))
       /\ (pending = "frame" => phase = "design" /\ ~delegated)
       /\ (mode = "repairOnly" => phase = "repair")
       /\ (phase = "design" /\ pending # "frame" => drawing \in {"running", "rejected"})
       /\ pending # "outsideAssignment"
       /\ (phase = "repair" => repairs \in {"running", "rejected"} /\ permit = request.expected)
     ]_vars

PhaseChanges ==
  [][ /\ (~grant => UNCHANGED review)
      /\ (delegated => delegated')
      /\ (phase # "design" => phase' # "design")
      /\ (phase = "done" => phase' = "done")
      /\ (jobs = "rejected" => jobs' # "completed")
      /\ (phase' # phase /\ pending \in RoundActions => request.expected = round)
      /\ (round # round' =>
            phase = "checking" /\ verified /\ phase' = "repair" /\ round' = round + 1)
      /\ (phase = "repair" /\ phase' = "checking" =>
            repairs = "completed" /\ evidence' = {})
      /\ (phase' = "done" /\ pending = "confirm" => verified)
    ]_vars

SuccessorProtected == [][("successor" \in owners => UNCHANGED <<owners, doc>>)]_vars
EventuallyReleased == (~grant) ~> ("turn" \notin owners)
=============================================================================
