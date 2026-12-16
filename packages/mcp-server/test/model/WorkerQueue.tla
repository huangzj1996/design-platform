---- MODULE WorkerQueue ----
EXTENDS Naturals, FiniteSets
VARIABLES limit, setting, live, waiting, done, stopped
vars == <<limit, setting, live, waiting, done, stopped>>

Jobs == 1..3
Init ==
  /\ limit \in 1..2 /\ setting = limit /\ stopped = FALSE
  /\ waiting = Jobs /\ done = {}
  /\ live = [w \in 1..2 |-> 0]

Active == {w \in 1..2 : live[w] # 0}
Running == {live[w] : w \in Active}
\* Second job needs the first result. The third is independent.
Ready == {j \in waiting : j # 2 \/ 1 \in done}
Available == Ready # {} /\ Cardinality(Active) < limit
Dispatch ==
  /\ ~stopped /\ Ready # {}
  /\ \E w \in (1..limit) \ Active:
        LET j == CHOOSE i \in Ready : \A k \in Ready : i <= k
        IN  /\ live' = [live EXCEPT ![w] = j]
            /\ waiting' = waiting \ {j}
  /\ UNCHANGED <<limit, setting, done, stopped>>

Complete ==
  /\ \E w \in Active:
        /\ live' = [live EXCEPT ![w] = 0]
        /\ done' = done \cup {live[w]}
  /\ UNCHANGED <<limit, setting, waiting, stopped>>

Adjust ==
  /\ ~stopped /\ setting' = 3 - setting
  /\ UNCHANGED <<limit, live, waiting, done, stopped>>

Stop ==
  /\ ~stopped /\ stopped' = TRUE /\ waiting' = {}
  /\ live' = [w \in 1..2 |-> 0]
  /\ UNCHANGED <<limit, setting, done>>

Next == Dispatch \/ Complete \/ Adjust \/ Stop
Spec == Init /\ [][Next]_vars /\ WF_vars(Dispatch)
FrozenLimit == Active \subseteq 1..limit
Independent == 2 \in Running => 1 \in done
Exclusive ==
  /\ Cardinality(Running) = Cardinality(Active)
  /\ Running \cap (waiting \cup done) = {}
  /\ (~stopped => Jobs = Running \cup waiting \cup done)
  /\ (stopped => Active = {} /\ waiting = {})
Refill == Available ~> ~Available
====
