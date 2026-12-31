# Archive

What is done, kept as it was written. What comes next is in the [roadmap](../roadmap.md).

- [Phases 0 to 9](phases-0-to-9.md): reviews, checks, playbooks, lessons, settings, the building, up to 0.3.1
- [Phases 10 to 14](phases-10-to-14.md): easier to start and reach, 0.4.0
- [Phases 15 to 19](benchmarks.md): shared benchmarks
- [Phases 20 to 26](phases-20-to-26.md): notifications, results and changes, checkpoints, small jobs, routines, connections, memory and your own git, 0.5.0 to 0.7.0
- [Phases 27 to 29](phases-27-to-29.md): backups, the threat model and the audit, the PC it runs on, your phone, 0.8.0
- [The changelog up to 0.5.0](changelog.md): what each version before 0.6.0 brought
- [The review for 1.0.0](review-for-1.0.0.md): where phases 27 to 31 come from
- [A review of 0.8.0](review-of-0.8.0.md): what was found, what is on the roadmap for it, and what wasn't so

When all of a phase is done, its tickets move to `tickets/` here.

## The roadmap as it was on 2026-12-30

As of 2026-12-30. Phases 0 to 16 are done, and so is phase 20, but for trying
[notifications](phases-20-to-26.md#notifications) on two more systems. 0.5.0 is released, with both. Now the
rest of the [benchmarks](benchmarks.md#shared-benchmarks-research-and-design) is built, phases 17 to 19.
After that come phases 21 to 24: [seeing and changing results, checkpoints you choose,
small jobs and routines](phases-20-to-26.md#after-done-research-and-design), released together as 0.6.0.
Phases 25 and 26, connections, memory and your own git, are for 0.7.0. Then
[two releases lead to 1.0.0](review-for-1.0.0.md#towards-100-review-and-design): 0.8.0 is about safety,
backups and the PC it runs on (phases 27 to 29), and 0.9.0 about the last features and the full audit
(phase 30). 1.0.0 itself brings nothing new (phase 31), and 1.1.0 is about which model fits which work (phase 32). What may still follow is under
[Optional, for later](../roadmap.md#optional-for-later). Every item below ships as its own
pull request.

```mermaid
flowchart LR
  A["0 · Review leftovers"] --> B["1 · Baseline evals"]
  B --> C["2 · Checks on hand-in<br/>ADR-022"]
  B --> D["3 · Untrusted content<br/>ADR-024"]
  C --> E["4 · Playbooks<br/>ADR-023"]
  E --> F["5 · Lessons<br/>ADR-025"]
  A --> G["6 · Settings from clients<br/>ADR-027"]
  A -. done .-> R(("0.2.0 release"))
  F --> H["7 · Review and cleanup"]
  G --> H
  H --> I["8 · The other floors"]
  I --> J(("9 · 0.3.0 release"))
  J --> K["10 · Start and sign in<br/>from the CLI"]
  K --> L["11 · Stay signed in"]
  K --> M["12 · A PC at home"]
  K --> N["13 · First run<br/>in the browser"]
  L --> O(("14 · Docs, website,<br/>0.4.0 release"))
  M --> O
  N --> O
  O --> P["15 · Measure<br/>per position"]
  P --> Q["16 · Tests that<br/>cover more"]
  P --> S["17 · Run it from<br/>the CLI and web UI"]
  Q --> T["18 · Base runs,<br/>graphs, website"]
  S --> T
  T --> U["19 · Share results"]
  P --> V(("20 · Notifications,<br/>0.5.0 release"))
  V --> W["21 · Results<br/>and changes"]
  W --> X["22 · Checkpoints<br/>you choose"]
  X --> Y["23 · Small jobs"]
  Y --> Z(("24 · Routines,<br/>0.6.0 release"))
  Z --> AA["25 · Connections<br/>and memory"]
  AA --> AB(("26 · Your own git,<br/>0.7.0 release"))
  AB --> AC["27 · Backup<br/>and restore"]
  AB --> AD["28 · Boundaries<br/>and the audit"]
  AC --> AE(("29 · The PC it runs on,<br/>0.8.0 release"))
  AD --> AE
  AE --> AF(("30 · The last features and the audit,<br/>0.9.0 release"))
  AF --> AG(("31 · 1.0.0 release"))
  AG --> AH(("32 · Which model for which work,<br/>1.1.0 release"))
```

What is in each floor of the office building is in
[design/GAME.md](../../design/GAME.md). All of them are built.
