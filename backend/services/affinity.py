from collections import Counter, defaultdict
from dataclasses import dataclass

from backend.models.contracts import DataStatus
from backend.models.forecast import AffinityCell, AffinityNetwork, ArtistEdge, ArtistSummary, FeatureScore
from backend.providers.artists import normalize
from backend.services.forecast_evidence import comparison_distribution, distributions
from backend.services.market_history import artist_key

WEIGHTS = {
    "genre": 0.30,
    "geography": 0.20,
    "age": 0.15,
    "similar_artists": 0.10,
    "co_appearance": 0.10,
    "organizer_preferences": 0.15,
}


def bounded(value):
    return min(1.0, max(0.0, float(value)))


def normalized_set(labels):
    return {normalize(label) for label in labels if normalize(label)}


def jaccard(left, right):
    return len(left & right) / len(left | right) if left and right else None


@dataclass
class AffinityInputs:
    geo: dict
    age: dict
    history: dict
    preferences: dict
    name_count: Counter


def summarize(artist):
    return ArtistSummary(
        id=artist.id, name=artist.name, context=artist.disambiguation or artist.country, status=artist.profile_status,
    )


def build_affinity(artists, events, preferences, as_of, country=None):
    geo = {artist.id: distributions(artist, "geographic_audience_share", as_of) for artist in artists}
    age = {artist.id: distributions(artist, "age_demographic_share", as_of) for artist in artists}
    history = defaultdict(set)
    identities = Counter(artist_key(artist.name) for artist in artists)
    for artist in artists:
        if not artist.market or artist.market.country != country or identities[artist_key(artist.name)] != 1:
            continue
        for appearance in artist.market.appearances:
            if (
                appearance.kind == "festival" and appearance.edition_year and appearance.edition_year < as_of.year
                and appearance.performance_status not in {"disputed", "cancelled"}
            ):
                history[artist.id].add((appearance.name, appearance.edition_year))
    for event in events:
        if event.starts_at.date() < as_of and not event.id.startswith("demo-") and (
            country is None or country == event.country
        ):
            for artist_id in event.artist_ids:
                history[artist_id].add(event.id)
    preference_vectors = defaultdict(dict)
    for item in preferences:
        preference_vectors[item.artist_id][item.segment_id] = item.preference
    names = Counter(normalize(artist.name) for artist in artists)
    inputs = AffinityInputs(geo, age, history, preference_vectors, names)
    count = len(artists)
    matrix = [[AffinityCell(score=None, confidence=0, data_completeness=0, features={}) for _ in artists] for _ in artists]
    edges = []
    for i, artist in enumerate(artists):
        matrix[i][i] = AffinityCell(score=1, confidence=0, data_completeness=0, features={})
        for j in range(i):
            peer = artists[j]
            cell = pair_score(artist, peer, inputs)
            matrix[i][j] = matrix[j][i] = cell
            if cell.score is not None and cell.score > 0 and cell.confidence > 0:
                edges.append(ArtistEdge(source=peer.id, target=artist.id, affinity=cell.score, confidence=cell.confidence))
    groups = complete_link_groups(matrix)
    network = AffinityNetwork(
        artists=[summarize(artist) for artist in artists], matrix=matrix, edges=edges,
        overlap_groups=[[artists[index].id for index in group] for group in groups],
    )
    return network, groups, geo, preference_vectors


def pair_score(a, b, inputs):
    results = {}
    genre = jaccard(normalized_set(a.genres), normalized_set(b.genres))
    subgenre = jaccard(normalized_set(a.subgenres), normalized_set(b.subgenres))
    genre_evidence = [(score, weight) for score, weight in ((genre, 0.65), (subgenre, 0.35)) if score is not None]
    if genre_evidence:
        coverage = sum(weight for _, weight in genre_evidence)
        reliability = (0.55 if DataStatus.DEMO in {a.profile_status, b.profile_status} else 0.70) * coverage
        results["genre"] = (sum(score * weight for score, weight in genre_evidence) / coverage, reliability)
    for label, dimension in (("geography", inputs.geo), ("age", inputs.age)):
        comparable = comparison_distribution(dimension[a.id], dimension[b.id])
        if comparable is not None:
            results[label] = comparable
    names_a, names_b = normalized_set(a.similar_artists), normalized_set(b.similar_artists)
    direct = (
        (inputs.name_count[normalize(b.name)] == 1 and normalize(b.name) in names_a)
        or (inputs.name_count[normalize(a.name)] == 1 and normalize(a.name) in names_b)
    )
    if direct:
        results["similar_artists"] = (1.0, 0.55)
    elif names_a and names_b and inputs.name_count[normalize(a.name)] == inputs.name_count[normalize(b.name)] == 1:
        results["similar_artists"] = (0.0, 0.25)
    history_a, history_b = inputs.history[a.id], inputs.history[b.id]
    prior_pair = jaccard(history_a, history_b)
    if prior_pair is not None:
        results["co_appearance"] = (prior_pair, min(0.85, 0.40 + 0.10 * len(history_a | history_b)))
    values_a, values_b = inputs.preferences[a.id], inputs.preferences[b.id]
    common = sorted(values_a.keys() & values_b.keys())
    if common:
        agreement = 1 - sum(abs(values_a[key] - values_b[key]) for key in common) / len(common)
        results["organizer_preferences"] = (agreement, min(0.85, 0.35 + 0.08 * len(common)))
    available = sum(WEIGHTS[key] for key in results)
    if not available:
        return AffinityCell(score=None, confidence=0, data_completeness=0, features={})
    features = {
        label: FeatureScore(similarity=bounded(score), normalized_weight=WEIGHTS[label] / available, reliability=reliability)
        for label, (score, reliability) in results.items()
    }
    return AffinityCell(
        score=bounded(sum(item.similarity * item.normalized_weight for item in features.values())),
        confidence=bounded(sum(WEIGHTS[label] * item.reliability for label, item in features.items())),
        data_completeness=bounded(available), features=features,
    )


def complete_link_groups(matrix):
    groups = []
    for index in range(len(matrix)):
        eligible = [
            group for group in groups
            if all(matrix[index][other].score is not None and matrix[index][other].score >= 0.55
                   and matrix[index][other].confidence >= 0.12 for other in group)
        ]
        if not eligible:
            groups.append([index])
        else:
            best = max(eligible, key=lambda group: min(matrix[index][other].score for other in group))
            best.append(index)
    return groups


def explain_pair_overlap(artist_a, artist_b, cell: AffinityCell) -> dict:
    features = cell.features
    proxy = {key: value for key, value in features.items() if key != "co_appearance"}
    total = sum(value.normalized_weight for value in proxy.values())
    proxy_similarity = sum(value.normalized_weight * value.similarity for value in proxy.values()) / total if total else None
    genre = features.get("genre")
    events = features.get("co_appearance")
    shared = sorted(normalized_set(artist_a.genres) & normalized_set(artist_b.genres))
    reasons = ["Shared genres: " + ", ".join(shared[:4])] if shared else []
    if events:
        reasons.append("Shared event listings describe artist co-appearance.")
    if "organizer_preferences" in features:
        reasons.append("Organizer segment preferences contribute to proxy similarity.")
    if "geography" in features:
        reasons.append("Comparable geographic distributions contribute to proxy similarity.")
    if "similar_artists" in features and features["similar_artists"].similarity > 0:
        reasons.append("Catalog recommendations list these artists as similar.")
    return {
        "artist_a_id": artist_a.id,
        "artist_a_name": artist_a.name,
        "artist_b_id": artist_b.id,
        "overlap_score": cell.score,
        "confidence": cell.confidence,
        "observed_overlap": None,
        "measured_listener_overlap": None,
        "estimated_coattendance": None,
        "co_appearance_similarity": events.similarity if events else None,
        "genre_similarity": genre.similarity if genre else None,
        "proxy_similarity": proxy_similarity,
        "features": {key: value.model_dump() for key, value in features.items()},
        "explanation": " ".join(reasons) or "No comparable artist evidence.",
        "is_estimate": True,
    }
