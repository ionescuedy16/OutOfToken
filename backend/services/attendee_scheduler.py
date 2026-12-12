"""Personalized Attendee Scheduler for CROWDOS.

Grounded in:
- Eldan Cohen, Guoyu Huang & J. Christopher Beck (2017),
  "(I Can Get) Satisfaction: Preference-Based Scheduling for Concert-Goers at Multi-venue Music Festivals",
  https://tidel.mie.utoronto.ca/pubs/concert_sat2017.pdf

Strictly separated from Organizer Lineup Optimization:
Given a fixed festival timetable, computes an optimal individual itinerary respecting:
  - Personal artist preference weights
  - Must-see artist constraints
  - Non-overlapping show times
  - Inter-stage walking/travel times
  - Required rest/food breaks
  - Genre diversity preference
"""

from __future__ import annotations

from dataclasses import dataclass, field
from math import ceil


@dataclass(frozen=True)
class TimetableShow:
    performance_id: str
    artist_id: str
    artist_name: str
    stage_id: str
    day: int
    start_minute: int
    end_minute: int
    genres: tuple[str, ...] = ()


@dataclass(frozen=True)
class AttendeePreferences:
    artist_weights: dict[str, float]
    must_see_artist_ids: tuple[str, ...] = ()
    min_break_minutes: int = 20
    max_continuous_minutes: int = 180
    diversity_weight: float = 0.15
    walking_speed_m_per_min: float = 72.0


class InfeasibleAttendeeSchedule(ValueError):
    """Raised when must-see constraints cannot be simultaneously satisfied."""


def _walk_minutes(
    stage_a: str,
    stage_b: str,
    stage_distances: dict[tuple[str, str], float],
    speed: float,
) -> int:
    if stage_a == stage_b:
        return 0
    meters = stage_distances.get((stage_a, stage_b))
    if meters is None:
        meters = stage_distances.get((stage_b, stage_a), 180.0)
    return int(ceil(meters / max(1.0, speed)))


def solve_attendee_itinerary(
    shows: list[TimetableShow],
    prefs: AttendeePreferences,
    stage_distances: dict[tuple[str, str], float] | None = None,
) -> dict:
    """Exact branch-and-bound solver for personalized multi-day festival itineraries."""
    if any(show.end_minute <= show.start_minute for show in shows):
        raise InfeasibleAttendeeSchedule("Every show must end after it starts.")
    distances = stage_distances or {}
    must_see = set(prefs.must_see_artist_ids)

    # Filter to shows the attendee has positive preference for or marked must-see
    relevant = [
        s for s in shows
        if prefs.artist_weights.get(s.artist_id, 0.0) > 0 or s.artist_id in must_see
    ]
    by_day: dict[int, list[TimetableShow]] = {}
    for show in relevant:
        by_day.setdefault(show.day, []).append(show)

    # Check if all must-see artists exist in the timetable
    present_artists = {s.artist_id for s in relevant}
    missing_must_see = sorted(must_see - present_artists)
    if missing_must_see:
        raise InfeasibleAttendeeSchedule(
            f"Must-see artists are not present in the timetable: {', '.join(missing_must_see)}"
        )

    selected_all: list[dict] = []
    skipped_all: list[dict] = []
    total_utility = 0.0
    earned_preference = 0.0
    max_possible_utility = sum(max(0.0, prefs.artist_weights.get(s.artist_id, 1.0)) for s in relevant)

    for day in sorted(by_day):
        day_shows = sorted(by_day[day], key=lambda s: (s.start_minute, s.end_minute, s.performance_id))
        day_must_see = {s.artist_id for s in day_shows if s.artist_id in must_see}
        n = len(day_shows)

        # Precompute suffix upper bounds for branch-and-bound pruning
        weights = [max(0.0, prefs.artist_weights.get(s.artist_id, 1.0)) for s in day_shows]
        suffix_sum = [0.0] * (n + 1)
        for i in range(n - 1, -1, -1):
            suffix_sum[i] = suffix_sum[i + 1] + weights[i] + prefs.diversity_weight

        best_score = -1.0
        best_indices: list[int] | None = None

        def can_transition(prev_idx: int | None, next_idx: int, continuous_mins: int) -> tuple[bool, int]:
            nxt = day_shows[next_idx]
            dur = nxt.end_minute - nxt.start_minute
            if prefs.max_continuous_minutes > 0 and dur > prefs.max_continuous_minutes:
                return False, continuous_mins
            if prev_idx is None:
                return True, dur
            prev = day_shows[prev_idx]
            walk = _walk_minutes(prev.stage_id, nxt.stage_id, distances, prefs.walking_speed_m_per_min)
            gap = nxt.start_minute - prev.end_minute
            if gap < walk:
                return False, continuous_mins
            rest_time = gap - walk
            if rest_time >= prefs.min_break_minutes:
                return True, dur
            new_continuous = continuous_mins + gap + dur
            if prefs.max_continuous_minutes > 0 and new_continuous > prefs.max_continuous_minutes:
                return False, continuous_mins
            return True, new_continuous

        def dfs(idx: int, prev_idx: int | None, continuous_mins: int, score: float, chosen: list[int], seen_genres: set[str]):
            nonlocal best_score, best_indices
            if score + suffix_sum[idx] <= best_score + 1e-9:
                return
            if idx == n:
                chosen_artists = {day_shows[i].artist_id for i in chosen}
                if not day_must_see.issubset(chosen_artists):
                    return
                if score > best_score:
                    best_score = score
                    best_indices = list(chosen)
                return

            show = day_shows[idx]
            # Branch 1: Try attending show[idx]
            ok, next_cont = can_transition(prev_idx, idx, continuous_mins)
            if ok:
                new_genres = set(show.genres) - seen_genres
                diversity_bonus = prefs.diversity_weight if new_genres else 0.0
                chosen.append(idx)
                dfs(idx + 1, idx, next_cont, score + weights[idx] + diversity_bonus, chosen, seen_genres | set(show.genres))
                chosen.pop()

            # Branch 2: Skip show[idx] (only if not uniquely required by must-see)
            if show.artist_id not in day_must_see or any(
                day_shows[j].artist_id == show.artist_id for j in range(idx + 1, n)
            ):
                dfs(idx + 1, prev_idx, continuous_mins, score, chosen, seen_genres)

        dfs(0, None, 0, 0.0, [], set())
        if best_indices is None:
            raise InfeasibleAttendeeSchedule(
                f"Must-see artists on Day {day} cannot be attended together without violating overlap, walking time, or break constraints."
            )

        total_utility += max(0.0, best_score)
        chosen_set = set(best_indices)
        earned_preference += sum(weights[i] for i in best_indices)
        prev_show: TimetableShow | None = None
        for i in best_indices:
            s = day_shows[i]
            walk = _walk_minutes(prev_show.stage_id, s.stage_id, distances, prefs.walking_speed_m_per_min) if prev_show else 0
            rest = max(0, (s.start_minute - prev_show.end_minute) - walk) if prev_show else 0
            selected_all.append({
                "performance_id": s.performance_id,
                "artist_id": s.artist_id,
                "artist_name": s.artist_name,
                "stage_id": s.stage_id,
                "day": s.day,
                "start_minute": s.start_minute,
                "end_minute": s.end_minute,
                "preference_weight": round(weights[i], 3),
                "walk_minutes_from_previous": walk,
                "rest_minutes_before": rest,
                "must_see": s.artist_id in must_see,
            })
            prev_show = s

        for i, s in enumerate(day_shows):
            if i not in chosen_set:
                skipped_all.append({
                    "performance_id": s.performance_id,
                    "artist_id": s.artist_id,
                    "artist_name": s.artist_name,
                    "day": s.day,
                    "start_minute": s.start_minute,
                    "end_minute": s.end_minute,
                    "preference_weight": round(weights[i], 3),
                    "reason": "Conflicts with higher-utility itinerary, walking time, or break constraint.",
                })

    return {
        "itinerary": selected_all,
        "skipped_preferred": skipped_all,
        "total_utility": round(total_utility, 4),
        "satisfaction_ratio": round(earned_preference / max_possible_utility, 4) if max_possible_utility > 0 else None,
        "constraints_enforced": {
            "non_overlap": True,
            "walking_time_m_per_min": prefs.walking_speed_m_per_min,
            "min_break_minutes": prefs.min_break_minutes,
            "max_continuous_minutes": prefs.max_continuous_minutes,
        },
        "methodology_source": "Cohen, Huang & Beck (2017) — Preference-Based Scheduling for Concert-Goers at Multi-venue Music Festivals",
    }
