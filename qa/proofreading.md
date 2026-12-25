# Proofreading report: integrated website

Scope: `docs/index.html` and its theme/dark-mode image variants, checked against `content/copy.md`, `reference/product/README.md`, `reference/product/GAME.md`, `reference/product/positions.md`, `reference/product/tutorial.md`, `reference/product/LICENSE`, and `reference/IMAGES.md`. This is a review only; `docs/` was not edited.

## Coverage

All nine public sections were reviewed: opening/hero, Building, Tour, Workflow, Team, Controls, Open source, Get started, and Contact. The public text is shared across Retro/Cyber and light/dark settings; those choices change styling and swap themed images, not the HTML wording. I checked available Retro-light and Cyber-dark screenshots, including the board, and reviewed the picture/source switching and static alt text for the other variants. No theme-specific wording discrepancy was found.

- **Opening and Building:** ai.office spelling, headline, desktop/phone preview qualification, four available rooms, coming-soon floors, pages-only floors, and image descriptions checked. Claims align with the supplied building guide and image guide.
- **Tour:** inbox, team proposal, plan, task board, workers, and usage/cost text, screenshot links, and alt text checked. See the board correction below.
- **Workflow and Team:** approval points, when work starts, completion wording, position definition, and team adjustment checked. See the completion wording correction below.
- **Controls:** approvals, sandbox, network-default, container requirement, budgets, checks, and case-sensitive-drive warning checked. See the grammar correction below.
- **Open source:** MIT claim and repository/releases links agree with the supplied license and product README. Optional stars/release metadata stays hidden when unavailable; static links remain visible, as intended.
- **Get started:** Node.js version and setup command sequence checked against the supplied README; project-folder and Git instructions, model/setup wording, approval sequence, guide/positions links checked against the README and tutorial. No correction found. Guide URLs follow the paths in the supplied repository docs; live URL availability was not tested.
- **Contact:** GitHub issue link and copy agree; there is no contact form, as required.

## Corrections recommended

1. **Board screenshot alt text — factual mismatch.**
   - **Location:** `docs/index.html`, Tour → Task board, `<img alt>` for `tour-board-…` (Retro and Cyber, light and dark variants use this same alt text).
   - **Current:** “Make the menu file is in progress”.
   - **Change to:** “The Corner Bakery board shows Build the page under To Do, Make the menu file under Ready, and Write the texts under Done.”
   - **Why/source:** In the supplied board screenshots, “Make the menu file” is in the **READY** column, not **IN PROGRESS**. The themed screenshots retain the same labels: `docs/assets/ui/tour-board-retro-light.webp` and `docs/assets/ui/tour-board-cyber-dark.webp`. The Tour paragraph “Follow work that is to do, in progress or done” is also an incomplete summary of the six statuses shown (To Do, Ready, In Progress, Blocked, Review, Done); for accuracy, consider: “Track tasks by status: to do, ready, in progress, blocked, review or done.” Source for board concepts: `reference/product/positions.md`, “The task board.”

2. **Completion wording — align with the product action.**
   - **Location:** `docs/index.html`, Workflow, final step.
   - **Current:** “The project manager marks the project complete”.
   - **Change to:** “The project manager declares the project complete”.
   - **Why/source:** The product describes the lead project manager as declaring completion with `project_complete`; “marks” could imply a board/status edit. This also restores the approved wording in `content/copy.md`. Sources: `reference/product/README.md`, “Core Workflow,” step 8; `reference/product/positions.md`, “Project managers,” `project_complete`.

3. **Case-sensitive-drive note — grammar and plain-language clarity.**
   - **Location:** `docs/index.html`, Controls → “Know the limits”.
   - **Current:** “on a case-insensitive drive, code agents run can access files the sandbox is meant to protect.”
   - **Change to:** “On a case-insensitive drive, code run by agents can access files the sandbox is meant to protect.” For plainer wording, the full note could read: “Use a case-sensitive drive for your project. On a case-insensitive drive, code run by agents can access files the sandbox is meant to protect. Anything you allow workers to read is sent to your chosen model backend.”
   - **Why/source:** “code agents run” is ungrammatical and difficult to parse; the proposed wording keeps the warning intact. Source: `reference/product/README.md`, “Quick Start” and “Security Model”; also `reference/product/positions.md`, “The sandbox.”

No other spelling, ai.office capitalization, plain-language, factual, approval-moment, setup-command, guide/contact-link, screenshot-label, preview or unavailable-state issue was found in the reviewed public content.