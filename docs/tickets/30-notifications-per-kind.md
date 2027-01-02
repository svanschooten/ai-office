# Choose per kind how you are told

Phase 30. [Roadmap](../roadmap.md)

Asked for by the owner (2026-12-31): finer control of
[notifications](../archive/phases-20-to-26.md), in the CLI, the web UI and the building.

- **Per kind,** such as budgets, a choice of *all*, *popup*, *sound* or *none*, in place of the
  checkbox, and a **Test** button that tells you in the way chosen.
- **The section "How to tell you" goes,** as each kind says it now.
- **The count in the page title is always on,** without a switch.
- **After the upgrade** each kind keeps what it did: its switch and the old ways together make its
  choice.
- **Phones:** a phone is told of each kind that isn't on *none*; sound and popup are its own
  settings. The page says so.

## Decided while building

- **A phone is told of a kind on *sound* alone:** it was told of every kind that was on, and it has no sound of ours to play instead. The owner can still decide otherwise.
- **`notifications.kinds.<kind>`** holds the choice. A `true` or `false` from before is still read, together with the old `notifications.ways`, which nothing shows or asks any more. The settings form leaves the section out: the bell has it.
- **On with popup and sound both off** (counted in the title only) has no choice of its own: it becomes *none*, which does the same.
- **The title counts everything that waits** (owner, 2027-01-02), also of a kind on *none*: that is no popup, no sound and no phone. `GET /notifications` lists every kind. A *gitignore* message is still not sent on *none*.
- **Older clients:** `GET /notifications` still says `kinds` and `ways` as switches, beside the new `choices`. Their switch for a way changes nothing for a kind that has a choice.
- **`test <kind>`** takes the place of `test [ways...]`. A kind on *none* is not told, and it says so.
