"""Seeded synthetic demand stress tests with paired draws across schedules."""

import numpy as np


def wilson(successes, trials):
    rate = successes / trials
    z = 1.959963984540054
    denominator = 1 + z * z / trials
    center = (rate + z * z / (2 * trials)) / denominator
    half = z * np.sqrt(rate * (1 - rate) / trials + z * z / (4 * trials**2)) / denominator
    return [max(0.0, center - half), min(1.0, center + half)]


def simulate_demand(profiles, capacities, artist_ids, *, seed, trials=256):
    artists = sorted(set(artist_ids))
    rng = np.random.default_rng(seed)
    global_scale = rng.lognormal(-0.15**2 / 2, 0.15, trials)
    artist_scale = rng.lognormal(-0.12**2 / 2, 0.12, (len(artists), trials))
    shifts = rng.integers(-15, 16, (len(artists), trials))
    peaks = {stage: np.zeros(trials) for stage in capacities}
    artist_index = {artist: index for index, artist in enumerate(artists)}
    for stage, artist, start, end, demand in profiles:
        index = artist_index[artist]
        # Shift the entire set window against the same daily audience arrival curve.
        minutes = np.clip(np.arange(start, end) + shifts[index, :, None], 0, len(demand) - 1)
        draws = np.max(demand[minutes], axis=1) * global_scale * artist_scale[index]
        np.maximum(peaks[stage], draws, out=peaks[stage])

    def summary(load, capacity):
        exceedances = int(np.count_nonzero(load > capacity))
        return {
            "probability": exceedances / trials,
            "probability_95_ci": wilson(exceedances, trials),
            "median_peak": float(np.median(load)),
            "peak_90_interval": np.quantile(load, [0.05, 0.95]).tolist(),
        }

    any_excess = np.logical_or.reduce([peaks[stage] > capacity for stage, capacity in capacities.items()])
    return {
        "seed": seed,
        "trials": trials,
        "basis": "Synthetic preferred-demand stress test. Same draws across schedules.",
        "assumptions": {
            "festival_log_sd": 0.15,
            "artist_log_sd": 0.12,
            "arrival_shift_minutes": [-15, 15],
        },
        "any_stage_exceedance_probability": float(np.mean(any_excess)),
        "any_stage_exceedance_95_ci": wilson(int(np.count_nonzero(any_excess)), trials),
        "stages": {stage: summary(load, capacities[stage]) for stage, load in peaks.items()},
    }
