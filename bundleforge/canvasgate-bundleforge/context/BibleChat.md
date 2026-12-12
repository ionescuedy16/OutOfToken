---
policy: biblechat-idea-filter
version: 1
workspace: Bible Chat
---

# Bible Chat intake policy

Bible Chat is a mobile spiritual and guided reflection app built on React Native, Node.js / Genezio Serverless, PostgreSQL, LLM Orchestrator API, and Firebase Cloud Messaging.

## Scope & Impact Rules
- `in_scope`: Must serve daily spiritual habits, guided reflection, prayer journaling, audio devotionals, or church/community reading groups. Purely cosmetic branding tweaks (e.g., neon colors or fonts) fail `in_scope` / `has_impact`.
- `has_impact`: Must measurably improve Day-7/Day-30 retention, prayer journaling depth, or community reading engagement.
- `feasible`: Must fit React Native iOS/Android, Genezio serverless crons, PostgreSQL, or FCM constraints.
- `duplicate_confirmed`: Confirm whether an idea duplicates an existing reflection/streak item without adding user value.
- `relationship` & `match_verified`: Prefer merging into an existing retention bundle (e.g. `Daily Guided Habit & Reflection Loop`) when verified; otherwise bundle verified pending community ideas or route standalone ideas to `pending`.
