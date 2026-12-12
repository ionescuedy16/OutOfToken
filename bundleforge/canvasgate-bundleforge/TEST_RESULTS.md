# BundleForge Idea Filter test results

**50/50 passed.**

Each case runs the real CanvasGate workflow with model calls disabled. It checks a single verdict, the expected routing edge, the pinned BundleForge context and unchanged input.

## Send configurable deadline reminders

| Case | Expected | Actual | Deciding gate | Result |
| --- | --- | --- | --- | --- |
| Valid candidate | merge_existing | merge_existing | existing_match_verified | Pass |
| Outside workspace scope | rejected | rejected | in_scope_violated | Pass |
| No concrete impact | rejected | rejected | has_impact_violated | Pass |
| Known feasibility blocker | rejected | rejected | feasible_violated | Pass |
| Missing impact assessment | needs_input | needs_input | has_impact_verified | Pass |
| Feasibility is a string | needs_input | needs_input | feasible_verified | Pass |
| Confirmed duplicate | duplicate | duplicate | duplicate_confirmed | Pass |
| Unknown relationship | needs_input | needs_input | relationship_standalone | Pass |
| Unverified match | needs_input | needs_input | existing_match_verified | Pass |
| Unsupported schema version | needs_input | needs_input | schema | Pass |

## Export a project activity timeline

| Case | Expected | Actual | Deciding gate | Result |
| --- | --- | --- | --- | --- |
| Valid candidate | create_bundle | create_bundle | pending_match_verified | Pass |
| Outside workspace scope | rejected | rejected | in_scope_violated | Pass |
| No concrete impact | rejected | rejected | has_impact_violated | Pass |
| Known feasibility blocker | rejected | rejected | feasible_violated | Pass |
| Missing impact assessment | needs_input | needs_input | has_impact_verified | Pass |
| Feasibility is a string | needs_input | needs_input | feasible_verified | Pass |
| Confirmed duplicate | duplicate | duplicate | duplicate_confirmed | Pass |
| Unknown relationship | needs_input | needs_input | relationship_standalone | Pass |
| Unverified match | needs_input | needs_input | pending_match_verified | Pass |
| Unsupported schema version | needs_input | needs_input | schema | Pass |

## Save a personal dashboard view

| Case | Expected | Actual | Deciding gate | Result |
| --- | --- | --- | --- | --- |
| Valid candidate | pending | pending | relationship_standalone | Pass |
| Outside workspace scope | rejected | rejected | in_scope_violated | Pass |
| No concrete impact | rejected | rejected | has_impact_violated | Pass |
| Known feasibility blocker | rejected | rejected | feasible_violated | Pass |
| Missing impact assessment | needs_input | needs_input | has_impact_verified | Pass |
| Feasibility is a string | needs_input | needs_input | feasible_verified | Pass |
| Confirmed duplicate | duplicate | duplicate | duplicate_confirmed | Pass |
| Unknown relationship | needs_input | needs_input | relationship_standalone | Pass |
| Unverified match | needs_input | needs_input | existing_match_verified | Pass |
| Unsupported schema version | needs_input | needs_input | schema | Pass |

## Show failed import rows before retry

| Case | Expected | Actual | Deciding gate | Result |
| --- | --- | --- | --- | --- |
| Valid candidate | merge_existing | merge_existing | existing_match_verified | Pass |
| Outside workspace scope | rejected | rejected | in_scope_violated | Pass |
| No concrete impact | rejected | rejected | has_impact_violated | Pass |
| Known feasibility blocker | rejected | rejected | feasible_violated | Pass |
| Missing impact assessment | needs_input | needs_input | has_impact_verified | Pass |
| Feasibility is a string | needs_input | needs_input | feasible_verified | Pass |
| Confirmed duplicate | duplicate | duplicate | duplicate_confirmed | Pass |
| Unknown relationship | needs_input | needs_input | relationship_standalone | Pass |
| Unverified match | needs_input | needs_input | existing_match_verified | Pass |
| Unsupported schema version | needs_input | needs_input | schema | Pass |

## Group search by result type

| Case | Expected | Actual | Deciding gate | Result |
| --- | --- | --- | --- | --- |
| Valid candidate | create_bundle | create_bundle | pending_match_verified | Pass |
| Outside workspace scope | rejected | rejected | in_scope_violated | Pass |
| No concrete impact | rejected | rejected | has_impact_violated | Pass |
| Known feasibility blocker | rejected | rejected | feasible_violated | Pass |
| Missing impact assessment | needs_input | needs_input | has_impact_verified | Pass |
| Feasibility is a string | needs_input | needs_input | feasible_verified | Pass |
| Confirmed duplicate | duplicate | duplicate | duplicate_confirmed | Pass |
| Unknown relationship | needs_input | needs_input | relationship_standalone | Pass |
| Unverified match | needs_input | needs_input | pending_match_verified | Pass |
| Unsupported schema version | needs_input | needs_input | schema | Pass |
