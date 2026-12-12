import re
from dataclasses import dataclass

import numpy as np

from backend.services.forecast_evidence import AGE_BANDS

MUSIC = ("electronic", "urban", "guitar", "mixed")
GEOGRAPHIES = ("local", "regional", "travel")
AGE_GROUPS = AGE_BANDS

# These rows are assumptions for a synthetic market.
MUSIC_WEIGHTS = np.array([0.32, 0.27, 0.23, 0.18])
GEOGRAPHY_WEIGHTS = np.array([0.48, 0.37, 0.15])
MUSIC_PROFILES = np.array([
    [0.83, 0.05, 0.03, 0.09], [0.05, 0.81, 0.03, 0.11],
    [0.04, 0.04, 0.83, 0.09], [0.23, 0.24, 0.23, 0.30],
])
AGE_PROFILES = np.array([
    [0.04, 0.42, 0.36, 0.13, 0.05], [0.09, 0.47, 0.31, 0.09, 0.04],
    [0.04, 0.22, 0.31, 0.26, 0.17], [0.08, 0.32, 0.28, 0.19, 0.13],
])
GENRE_WORDS = (
    {"electronic", "edm", "house", "techno", "trance", "dance", "dubstep", "dnb"},
    {"rap", "hip hop", "trap", "grime", "rnb", "drill", "hiphop"},
    {"rock", "indie", "metal", "punk", "emo", "folk", "alternative"},
    {"pop", "jazz", "soul", "latin", "classical", "funk", "world"},
)


@dataclass
class Audience:
    ids: tuple[str, ...]
    geography: tuple[str, ...]
    population: np.ndarray
    age: np.ndarray
    music: np.ndarray
    accessibility: np.ndarray
    preferences: np.ndarray
    baseline_interest: np.ndarray


def apportion(total, raw, capacities):
    whole = np.floor(raw).astype(np.int64)
    remaining = total - int(whole.sum())
    candidates = np.flatnonzero(whole < capacities)
    order = candidates[np.argsort(-(raw - whole)[candidates], kind="stable")]
    if remaining < 0 or remaining > len(order):
        raise ArithmeticError("Apportionment could not conserve the requested total")
    whole[order[:remaining]] += 1
    return whole


def allocate_owners(population, total, attractiveness):
    if total == 0:
        return np.zeros_like(population)
    if total == int(population.sum()):
        return population.copy()
    lower, upper = 0.0, 1 / float(attractiveness.min())
    for _ in range(60):
        middle = (lower + upper) / 2
        expected = population * np.minimum(1, attractiveness * middle)
        if expected.sum() <= total:
            lower = middle
        else:
            upper = middle
    return apportion(total, population * np.minimum(1, attractiveness * lower), population)


def genre_vector(artist):
    labels = " ".join(
        " ".join(re.findall(r"\w+", label.casefold()))
        for label in artist.genres + artist.subgenres
    )
    flags = np.array([
        any(re.search(rf"\b{re.escape(word)}\b", labels) for word in group)
        for group in GENRE_WORDS
    ], dtype=float)
    return flags / flags.sum() if flags.any() else None


def _mainstream_crossover(artist) -> float:
    """Bounded crossover draw [0, 0.45] for verified high-reach streaming artists.

    Global superstars (e.g., 20M-70M+ Spotify monthly listeners) draw festivalgoers
    across genres rather than only pure genre diehards. Returns 0 when no verified
    Spotify monthly listener metric is present.
    """
    import math
    for key, item in (artist.metrics or {}).items():
        metric_name = getattr(item, "metric", key)
        if metric_name == "spotify_monthly_listeners" and item.value is not None and item.value >= 1_000_000:
            # 1M -> 0.00, 10M -> 0.22, 30M -> 0.33, 67M -> 0.40, 100M+ -> 0.44
            return min(0.45, max(0.0, (math.log10(float(item.value)) - 6.0) * 0.22))
    return 0.0


def build_audience(market, settings, artists, organizer_preferences):
    geography = tuple(region for region in GEOGRAPHIES for _ in MUSIC)
    ids = tuple(f"{region}-{style}" for region in GEOGRAPHIES for style in MUSIC)
    music = np.tile(MUSIC_PROFILES, (len(GEOGRAPHIES), 1))
    age = np.tile(AGE_PROFILES, (len(GEOGRAPHIES), 1))
    weights = np.outer(GEOGRAPHY_WEIGHTS, MUSIC_WEIGHTS).ravel()
    population = apportion(market.population, market.population * weights / weights.sum(), np.full(len(ids), market.population))
    accessibility = np.repeat([
        settings.local_accessibility, settings.regional_accessibility, settings.travel_accessibility,
    ], len(MUSIC))
    preferences = np.empty((len(ids), len(artists)))
    for index, artist in enumerate(artists):
        vector = genre_vector(artist)
        crossover = _mainstream_crossover(artist)
        base_values = 0.12 + 0.8 * (music @ vector) if vector is not None else np.full(len(ids), 0.36)
        values = np.clip(base_values + crossover * (1.0 - base_values), 0.0, 0.98)
        explicit = organizer_preferences[artist.id]
        preferences[:, index] = [explicit.get(segment, float(value)) for segment, value in zip(ids, values)]
    baseline_interest = np.clip(settings.baseline_interest * np.tile([1.10, 0.98, 0.94, 1.0], 3), 0, 1)
    return Audience(ids, geography, population, age, music, accessibility, preferences, baseline_interest)
