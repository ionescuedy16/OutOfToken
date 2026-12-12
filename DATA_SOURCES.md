# CROWDOS · NIBIRU digital twin: data sources and assumptions

CROWDOS is a planning simulation. It is **not** a certified crowd-safety assessment, a surveyed site plan or a live tracking system.

Every value in the UI carries one of four labels:

| Label | Meaning |
|---|---|
| **VERIFIED** | Stated in an official NIBIRU source listed below. |
| **ESTIMATED** | Traced from the official map or set as a planning assumption. |
| **SIMULATED** | Output of the CROWDOS simulation engine. Not real visitors. |
| **UNAVAILABLE** | No reliable source. |

## Sources

| Source | Retrieved | Stored locally | Used for |
|---|---|---|---|
| Official map 2026: https://nibiru.net/harta/harta-oficiala-2026-v2.webp | 2026 build session | `reference/harta-oficiala-2026-v2.webp` | Layout, zone names, legend letters, paths, entrances, surroundings |
| Access map: https://nibiru.net/map/map-image.jpg | same | `reference/map-image.jpg` | Parking, bus station, DN 39 / DE 305 access, orientation (sea to the east) |
| https://nibiru.net/ | same | not stored | Resort description, festival names listed for Nibiru Arena |
| https://nibiru.net/en/promenade | same | not stored | Facts quoted in zone panels (see below) |

The map images are stored only as reference material for this planning tool. They remain © NIBIRU and are not redistributed in the app bundle.

### VERIFIED facts (nibiru.net/en/promenade, nibiru.net)
- The Promenade covers "over 50,000 sqm" and opens every day from 17:00.
- 40 m Ferris wheel; zipline; roller rink; official outdoor basketball court; 2 padel courts; Gaming Café and VR; Hype Play; Planets Museum; MINA immersive projections; Book Zone.
- Amusement park with carousels, Fly Tour, a pendulum ride and electric cars.
- "Over 5,000 trees & plants"; "over 20 food concepts"; "over 30 restaurants and cafés".
- Center Stage concerts are included in the Promenade ticket. Nibiru Arena and Berăria NIBIRU need separate tickets.
- 2027 festivals listed for Nibiru Arena: STARDUST (13–15 Aug), Rock Days.
- Zone names and legend letters (A–V, partners, food/fashion numbering) come from the official map legend.

## ESTIMATED geometry
- **Reference frame:** polygon and node coordinates are pixels in the official map downscaled to 2576×1352 (×0.6708 of the 3840×2016 original).
- **Scale: 0.35 m/px.** Calibrated from the drawn basketball court (28×15 m standard) and the two padel courts (20×10 m each), and checked against the railway-to-shore distance. The error is probably ±15 %.
- **North:** map up = north, with the sea to the east. Both official maps agree on this.
- **Zone polygons** are hand-traced. `areaConfidence: "traced"` means the outline is clearly drawn on the map. `"rough"` means the outline was inferred from icons or labels. The UI shows p/m² only for traced zones; rough zones get a relative density (percentage of planning capacity).
- **Placement inferences:**
  - Ferris wheel (H): placed at the row of gondolas drawn at legend H. The 3D wheel uses the verified 40 m height; spoke and gondola counts are estimated.
  - Space Theatre (I): the geodesic dome next to legend I.
  - Zipline (J): the drawn cable from the park gate to legend J.
  - The striped tent on the south lawn is not named in the legend, so its name is marked UNAVAILABLE.
- **Structure heights and shapes** are visual reconstructions. Planet sculptures are scaled to 55 % of the map drawing.
- **Shipwreck:** the wreck drawn offshore is placed approximately (commonly identified as the Evangelia wreck at Costinești).
- **Pedestrian network** (`frontend/src/data/nibiru-pathways.json`): traced from paved paths on the map. Path widths (4–14 m) are estimates.

## ESTIMATED planning parameters (configurable)
| Parameter | Default | Where |
|---|---|---|
| Capacity | traced area × `planningDensity` (0.1–1.8 p/m² per zone) | `nibiru-zones.json`, editable in Edit Map |
| Attendees | 15,000 | Scenario panel |
| Arena ticket share | 45 % of attendees eligible | `SimParams.arena_ticket_share` |
| Walking speed | 1.1 m/s (agents 0.9–1.5 m/s) | engine / agent controller |
| Entrance split | NW 55 %, SE 25 %, S 20 % | `SimParams.entrance_weights` |
| Gate throughput | 45 p/min per entrance | `SimParams.entrance_rate_per_min` |
| Dwell times, attraction weights, service rates | see `backend/crowdos/engine.py` | engine constants |
| Density thresholds | 1.0 / 2.0 / 3.5 p/m² | Legend → Thresholds |
| Utilisation thresholds | 50 / 75 / 90 % | Legend → Thresholds |
| Sunset | about 20:15 (mid-August, Costinești) | `Lighting.tsx` |

These thresholds drive the color scale only. They are **not** claims about certified safety limits.

## SIMULATED data
- The **lineup** (`frontend/src/data/nibiru-lineup-sample.json`) uses **fictional artists** with invented times and popularity scores. It is not the NIBIRU programme. Replace it with a real configured lineup if you have one.
- All occupancy, density, waiting times, stage demand, flows and agent movement come from the seeded CROWDOS engine.
- `frontend/public/sim/reference-sim.json` is a cached run of the reference layout and sample lineup, used when the API is unreachable.

## UNAVAILABLE
- Real attendance figures, certified or licensed capacities, real gate locations and throughput, live visitor positions, surveyed dimensions and the real 2026 schedule.
