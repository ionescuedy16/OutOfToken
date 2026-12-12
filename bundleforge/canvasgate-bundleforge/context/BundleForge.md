---
policy: bundleforge-idea-filter
version: 1
---

# BundleForge intake policy

BundleForge stores submissions privately and routes an idea to an existing bundle, a new bundle made from related pending ideas, the pending inbox, or rejection. The workflow applies across workspaces. The scope comes from the current workspace or product brief.

| Input field | Meaning |
| --- | --- |
| `schema_version` | Numeric version of the input contract. Supported version is `1`. |
| `in_scope` | The idea is within the selected workspace’s approved scope. |
| `has_impact` | The proposal addresses a concrete user or product outcome. |
| `feasible` | The proposal fits known technical and operational constraints. |
| `duplicate_confirmed` | A reviewer or an exact-match check has confirmed whether the idea repeats an existing submission without adding scope. |
| `relationship` | `existing_bundle`, `pending_ideas`, or `standalone`. Prefer an existing bundle when both types of match apply. |
| `match_verified` | For an existing bundle or related pending ideas, the proposed target was checked against the current workspace. For a new bundle, at least one related idea is still pending. |

Use YAML booleans for review fields. Omitting a field signals that the fact has not been verified. A confirmed scope, impact or feasibility failure routes the idea to `rejected`. A confirmed duplicate routes to `duplicate`. Unsupported or incomplete data routes to `needs_input`. Keep source IDs and the reason for the review in the note when available.

An eligible route is an intake decision. BundleForge is responsible for saving the idea and making any workspace update.
