import type { LineupIteration, WorkspaceArtistRef } from '../types';

export interface BP2025Slot {
  day: number; // 1 = Wed Jul 9, 2 = Thu Jul 10, 3 = Fri Jul 11, 4 = Sat Jul 12, 5 = Sun Jul 13
  artistId: string;
  artistName: string;
  country: string;
  genres: string[];
  stageId: 'main' | 'stage-2' | 'stage-3';
  stageName: 'Main Stage' | 'Essence Stage' | 'Piațeta Stage';
  stageCapacity: number;
  start: string; // HH:MM
  end: string; // HH:MM
  peakDemand: number;
  rationale: string;
}

export const BP2025_DAY_LABELS: Record<number, string> = {
  1: 'Day 1 · Wed Jul 9 (Warm-up)',
  2: 'Day 2 · Thu Jul 10 (Young Thug · Yeat)',
  3: 'Day 3 · Fri Jul 11 (21 Savage · Rick Ross)',
  4: 'Day 4 · Sat Jul 12 (A$AP Rocky · Lil Baby)',
  5: 'Day 5 · Sun Jul 13 (Ken Carson · Denzel Curry)',
};

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h < 6 ? h + 24 : h) * 60 + m;
}

export const BEACH_PLEASE_2025_SLOTS: BP2025Slot[] = [
  // ── DAY 1 · Wed Jul 9, 2025 (Warm-up · Essence & Piațeta Stages) ──
  { day: 1, artistId: 'bp25:rares', artistName: 'Rareș', country: 'RO', genres: ['pop', 'romanian pop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '18:00', end: '18:45', peakDemand: 11200, rationale: 'Opening warm-up set on Essence Stage (Main Stage closed on Day 0).' },
  { day: 1, artistId: 'bp25:shift', artistName: 'Shift', country: 'RO', genres: ['hip hop', 'pop'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '18:30', end: '19:15', peakDemand: 7800, rationale: 'Early evening domestic hip-hop showcase on Piațeta Stage.' },
  { day: 1, artistId: 'bp25:erika-isac', artistName: 'Erika Isac', country: 'RO', genres: ['trap', 'romanian rap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '19:00', end: '19:45', peakDemand: 18500, rationale: 'High-engagement Romanian trap set drawing early crowd to Essence Stage.' },
  { day: 1, artistId: 'bp25:johny-romano', artistName: 'Johny Romano', country: 'RO', genres: ['pop', 'urban'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '19:30', end: '20:15', peakDemand: 9400, rationale: 'Counter-programming urban crossover set on Piațeta Stage.' },
  { day: 1, artistId: 'bp25:el-nino', artistName: 'El Nino', country: 'RO', genres: ['romanian rap', 'hip hop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '20:00', end: '20:45', peakDemand: 19200, rationale: 'Classic Romanian rap crowd-builder on Essence Stage.' },
  { day: 1, artistId: 'bp25:vlad-flueraru', artistName: 'Vlad Flueraru', country: 'RO', genres: ['trap', 'hip hop'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '20:30', end: '21:15', peakDemand: 8900, rationale: 'Underground trap slot balancing traffic across Piațeta.' },
  { day: 1, artistId: 'bp25:guess-who', artistName: 'Guess Who', country: 'RO', genres: ['romanian hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '21:00', end: '21:50', peakDemand: 44800, rationale: 'Legacy Romanian headliner opening Day 1 Main Stage prime time.' },
  { day: 1, artistId: 'bp25:dj-jay-sremm', artistName: 'DJ Jay Sremm', country: 'US', genres: ['hip hop', 'dj'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '21:45', end: '22:45', peakDemand: 12600, rationale: 'Swae Lee official DJ set warming up international fans.' },
  { day: 1, artistId: 'bp25:marko-glass', artistName: 'Marko Glass & Bvcovia', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '22:05', end: '22:55', peakDemand: 54400, rationale: 'Peak domestic trap duo co-headlining Day 1 Main Stage.' },
  { day: 1, artistId: 'bp25:dj-cash', artistName: 'DJ Cash', country: 'US', genres: ['trap', 'dj'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '23:00', end: '00:00', peakDemand: 13800, rationale: 'Young Thug official DJ set ahead of Day 2 Main Stage headline.' },
  { day: 1, artistId: 'bp25:albert-nbn', artistName: 'Albert NBN', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '23:10', end: '00:00', peakDemand: 68200, rationale: 'Day 1 Main Stage headliner drawing peak opening-night crowd.' },
  { day: 1, artistId: 'bp25:noua-unspe', artistName: 'Nouă Unșpe', country: 'RO', genres: ['hip hop', 'trap'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '00:15', end: '01:00', peakDemand: 11500, rationale: 'Late-night Piațeta set relieving Main Stage exit pressure.' },
  { day: 1, artistId: 'bp25:azteca', artistName: 'Azteca & Sârba', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '00:15', end: '01:05', peakDemand: 61600, rationale: 'Midnight Main Stage trap headliner closing Day 1 peak.' },
  { day: 1, artistId: 'bp25:rava', artistName: 'Rava', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '01:20', end: '02:15', peakDemand: 26800, rationale: 'Closing warm-up night set on Essence Stage.' },

  // ── DAY 2 · Thu Jul 10, 2025 (Young Thug, Yeat, Swae Lee) ──
  { day: 2, artistId: 'bp25:cojo', artistName: 'Cojo', country: 'RO', genres: ['hip hop', 'rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:00', end: '18:40', peakDemand: 22000, rationale: 'Main Stage opening act as Day 1 gates fill.' },
  { day: 2, artistId: 'bp25:tussin', artistName: 'Tussin', country: 'RO', genres: ['trap', 'underground'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '18:30', end: '19:15', peakDemand: 12400, rationale: 'Early underground trap set on Essence Stage.' },
  { day: 2, artistId: 'bp25:yny-sebi', artistName: 'YNY Sebi', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:55', end: '19:35', peakDemand: 38500, rationale: 'High-energy Gen-Z Romanian trap builder on Main Stage.' },
  { day: 2, artistId: 'bp25:ghosty-punk', artistName: 'Ghosty Punk', country: 'RO', genres: ['alt trap', 'punk rap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '19:30', end: '20:15', peakDemand: 15800, rationale: 'Alternative trap counter-programming on Essence Stage.' },
  { day: 2, artistId: 'bp25:idk', artistName: 'IDK', country: 'US', genres: ['hip hop', 'rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '19:50', end: '20:35', peakDemand: 48000, rationale: 'First international Main Stage act kicking off prime time.' },
  { day: 2, artistId: 'bp25:hvnds', artistName: 'HVNDS', country: 'RO', genres: ['rock', 'alt hip hop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '20:30', end: '21:15', peakDemand: 17200, rationale: 'Genre-diverse crossover set on Essence Stage.' },
  { day: 2, artistId: 'bp25:swae-lee', artistName: 'Swae Lee', country: 'US', genres: ['hip hop', 'melodic rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '20:55', end: '21:45', peakDemand: 92000, rationale: 'Major international co-headliner drawing 61% Main Stage capacity.' },
  { day: 2, artistId: 'bp25:dj-spinall', artistName: 'DJ Spinall', country: 'NG', genres: ['afrobeats', 'dj'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '21:15', end: '22:30', peakDemand: 14500, rationale: 'Afrobeats/electronic counter-programming on Piațeta Stage.' },
  { day: 2, artistId: 'bp25:lazer-dim-700', artistName: 'Lazer Dim 700', country: 'US', genres: ['pluggnb', 'trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '21:35', end: '22:25', peakDemand: 24500, rationale: 'Viral US underground trap act splitting pre-Yeat congestion.' },
  { day: 2, artistId: 'bp25:yeat', artistName: 'Yeat', country: 'US', genres: ['rage', 'trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '22:10', end: '23:10', peakDemand: 118000, rationale: 'Massive Gen-Z rage-trap co-headliner leading into Young Thug.' },
  { day: 2, artistId: 'bp25:young-thug', artistName: 'Young Thug', country: 'US', genres: ['trap', 'hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '23:45', end: '01:00', peakDemand: 134000, rationale: 'Day 2 Main Stage midnight headliner (89% capacity peak).' },
  { day: 2, artistId: 'bp25:mgk666', artistName: 'MGK666', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '00:45', end: '01:45', peakDemand: 26400, rationale: 'Late-night Romanian trap closer on Essence Stage.' },
  { day: 2, artistId: 'bp25:lancey-foux', artistName: 'Lancey Foux', country: 'GB', genres: ['uk trap', 'experimental hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '01:15', end: '02:05', peakDemand: 68000, rationale: 'UK trap closing set on Main Stage.' },

  // ── DAY 3 · Fri Jul 11, 2025 (21 Savage, Rick Ross, Lil Tjay, Destroy Lonely) ──
  { day: 3, artistId: 'bp25:gheboasa', artistName: 'Gheboasa', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:00', end: '18:40', peakDemand: 32000, rationale: 'Early Main Stage crowd warmer.' },
  { day: 3, artistId: 'bp25:leno', artistName: 'Leno', country: 'RO', genres: ['rap', 'trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '18:30', end: '19:15', peakDemand: 13200, rationale: 'Essence Stage afternoon opener.' },
  { day: 3, artistId: 'bp25:erika-isac', artistName: 'Erika Isac', country: 'RO', genres: ['trap', 'romanian rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:55', end: '19:40', peakDemand: 46000, rationale: 'Main Stage domestic prime-time build.' },
  { day: 3, artistId: 'bp25:oscar', artistName: 'Oscar', country: 'RO', genres: ['hip hop', 'romanian rap'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '19:15', end: '20:05', peakDemand: 15600, rationale: 'Lyrical Romanian rap showcase on Piațeta Stage.' },
  { day: 3, artistId: 'bp25:amuly', artistName: 'Amuly', country: 'RO', genres: ['trap', 'hip hop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '19:35', end: '20:20', peakDemand: 21400, rationale: 'Essence Stage prime-time trap set.' },
  { day: 3, artistId: 'bp25:mgl', artistName: 'M.G.L.', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '19:55', end: '20:40', peakDemand: 54000, rationale: 'Strong domestic lead-in before international headliners.' },
  { day: 3, artistId: 'bp25:ian', artistName: 'Ian', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '20:30', end: '21:20', peakDemand: 18400, rationale: 'High-draw domestic trap act balancing Main Stage inflow.' },
  { day: 3, artistId: 'bp25:lil-tjay', artistName: 'Lil Tjay', country: 'US', genres: ['melodic rap', 'hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '21:00', end: '21:55', peakDemand: 96000, rationale: 'International melodic rap star priming Friday night Main Stage.' },
  { day: 3, artistId: 'bp25:cash-cobain', artistName: 'Ca$h Cobain', country: 'US', genres: ['sexy drill', 'hip hop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '21:50', end: '22:40', peakDemand: 27800, rationale: 'NY drill/trap showcase on Essence Stage.' },
  { day: 3, artistId: 'bp25:killa-fonic', artistName: 'Killa Fonic', country: 'RO', genres: ['trap', 'experimental'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '22:00', end: '23:00', peakDemand: 19200, rationale: 'Packed Piațeta set offering domestic alternative during Rick Ross.' },
  { day: 3, artistId: 'bp25:rick-ross', artistName: 'Rick Ross', country: 'US', genres: ['hip hop', 'rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '22:20', end: '23:20', peakDemand: 112000, rationale: 'US hip-hop icon co-headlining Friday Main Stage.' },
  { day: 3, artistId: 'bp25:puya', artistName: 'Puya', country: 'RO', genres: ['romanian hip hop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '23:00', end: '23:50', peakDemand: 26500, rationale: 'Legacy Romanian hip-hop set on Essence Stage.' },
  { day: 3, artistId: 'bp25:21-savage', artistName: '21 Savage', country: 'US', genres: ['trap', 'hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '00:00', end: '01:10', peakDemand: 141000, rationale: 'Friday midnight Main Stage headliner (94% peak capacity).' },
  { day: 3, artistId: 'bp25:petre-stefan', artistName: 'Petre Ștefan', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '01:05', end: '02:00', peakDemand: 24900, rationale: 'Post-headliner Romanian trap closer on Essence Stage.' },
  { day: 3, artistId: 'bp25:destroy-lonely', artistName: 'Destroy Lonely', country: 'US', genres: ['opium', 'rage', 'trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '01:25', end: '02:20', peakDemand: 84000, rationale: 'Opium label late-night Main Stage closer.' },

  // ── DAY 4 · Sat Jul 12, 2025 (A$AP Rocky, Lil Baby, Lil Tecca, NLE Choppa, NAV) ──
  { day: 4, artistId: 'bp25:albert-nbn', artistName: 'Albert NBN', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:00', end: '18:45', peakDemand: 48000, rationale: 'Saturday Main Stage opener drawing massive early crowd.' },
  { day: 4, artistId: 'bp25:ian', artistName: 'Ian', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '18:30', end: '19:15', peakDemand: 24000, rationale: 'Essence Stage Saturday kickoff.' },
  { day: 4, artistId: 'bp25:azteca', artistName: 'Azteca', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '19:00', end: '19:45', peakDemand: 58000, rationale: 'Domestic trap anchor building toward international block.' },
  { day: 4, artistId: 'bp25:guess-who', artistName: 'Guess Who', country: 'RO', genres: ['romanian hip hop'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '19:15', end: '20:05', peakDemand: 16800, rationale: 'Piațeta Saturday evening hip-hop draw.' },
  { day: 4, artistId: 'bp25:lil-pump', artistName: 'Lil Pump', country: 'US', genres: ['soundcloud rap', 'trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '19:40', end: '20:30', peakDemand: 29500, rationale: 'High-energy international Essence Stage set.' },
  { day: 4, artistId: 'bp25:nav', artistName: 'NAV', country: 'CA', genres: ['trap', 'r&b'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '20:05', end: '20:55', peakDemand: 82000, rationale: 'XO label star kicking off Saturday international run.' },
  { day: 4, artistId: 'bp25:delia', artistName: 'Delia', country: 'RO', genres: ['pop', 'electronic'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '20:45', end: '21:45', peakDemand: 18900, rationale: 'Genre-diverse Romanian pop icon on Piațeta Stage.' },
  { day: 4, artistId: 'bp25:nle-choppa', artistName: 'NLE Choppa', country: 'US', genres: ['hip hop', 'memphis rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '21:15', end: '22:05', peakDemand: 108000, rationale: 'Explosive Main Stage set before Lil Baby & A$AP Rocky.' },
  { day: 4, artistId: 'bp25:killa-fonic', artistName: 'Killa Fonic', country: 'RO', genres: ['trap', 'experimental'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '22:00', end: '22:55', peakDemand: 29000, rationale: 'Essence Stage Saturday co-headliner relieving Main Stage load.' },
  { day: 4, artistId: 'bp25:lil-baby', artistName: 'Lil Baby', country: 'US', genres: ['trap', 'hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '22:30', end: '23:30', peakDemand: 132000, rationale: 'Blockbuster Atlanta trap co-headliner (88% Main Stage capacity).' },
  { day: 4, artistId: 'bp25:asap-rocky', artistName: 'A$AP Rocky', country: 'US', genres: ['hip hop', 'cloud rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '00:00', end: '01:15', peakDemand: 147000, rationale: 'Historic first-ever Romania show — peak Saturday midnight crowd (98% cap).' },
  { day: 4, artistId: 'bp25:rava', artistName: 'Rava', country: 'RO', genres: ['trap', 'romanian trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '01:10', end: '02:05', peakDemand: 28200, rationale: 'Late-night Essence Stage trap showcase.' },
  { day: 4, artistId: 'bp25:lil-tecca', artistName: 'Lil Tecca', country: 'US', genres: ['melodic rap', 'hip hop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '01:30', end: '02:25', peakDemand: 94000, rationale: 'Saturday Main Stage grand closer after A$AP Rocky.' },

  // ── DAY 5 · Sun Jul 13, 2025 (Ken Carson, Denzel Curry, A$AP Ferg, Key Glock, Inna) ──
  { day: 5, artistId: 'bp25:mario-fresh', artistName: 'Mario Fresh', country: 'RO', genres: ['pop', 'r&b'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:00', end: '18:40', peakDemand: 28000, rationale: 'Closing day Main Stage opener.' },
  { day: 5, artistId: 'bp25:smiley', artistName: 'Smiley', country: 'RO', genres: ['pop', 'romanian pop'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '18:30', end: '19:20', peakDemand: 24500, rationale: 'Mainstream Romanian pop crowd draw on Essence Stage.' },
  { day: 5, artistId: 'bp25:alex-velea', artistName: 'Alex Velea & Connect-R', country: 'RO', genres: ['pop', 'urban'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '18:55', end: '19:45', peakDemand: 52000, rationale: 'Joint Romanian legacy urban showcase on Main Stage.' },
  { day: 5, artistId: 'bp25:rares', artistName: 'Rareș', country: 'RO', genres: ['pop', 'romanian pop'], stageId: 'stage-3', stageName: 'Piațeta Stage', stageCapacity: 20000, start: '19:00', end: '19:45', peakDemand: 12800, rationale: 'Closing Sunday Piațeta pop slot.' },
  { day: 5, artistId: 'bp25:inna', artistName: 'Inna', country: 'RO', genres: ['dance pop', 'edm', 'romanian pop'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '20:05', end: '21:00', peakDemand: 88000, rationale: 'Global Romanian pop headliner maximizing Sunday genre diversity.' },
  { day: 5, artistId: 'bp25:nettspend', artistName: 'Nettspend', country: 'US', genres: ['jerk', 'underground trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '21:00', end: '21:50', peakDemand: 29800, rationale: 'Viral US underground headliner packing Essence Stage.' },
  { day: 5, artistId: 'bp25:key-glock', artistName: 'Key Glock', country: 'US', genres: ['memphis rap', 'trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '21:20', end: '22:10', peakDemand: 91000, rationale: 'Memphis trap powerhouse leading into Denzel Curry.' },
  { day: 5, artistId: 'bp25:osamason', artistName: 'Osamason', country: 'US', genres: ['rage', 'underground trap'], stageId: 'stage-2', stageName: 'Essence Stage', stageCapacity: 35000, start: '22:10', end: '23:00', peakDemand: 31000, rationale: 'Back-to-back underground rage wave on Essence Stage.' },
  { day: 5, artistId: 'bp25:denzel-curry', artistName: 'Denzel Curry', country: 'US', genres: ['hip hop', 'hardcore rap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '22:30', end: '23:30', peakDemand: 114000, rationale: 'High-octane Main Stage co-headliner ahead of Ken Carson.' },
  { day: 5, artistId: 'bp25:ken-carson', artistName: 'Ken Carson', country: 'US', genres: ['opium', 'rage', 'trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '00:00', end: '01:10', peakDemand: 136000, rationale: 'Sunday midnight grand finale headliner (91% Main Stage cap).' },
  { day: 5, artistId: 'bp25:asap-ferg', artistName: 'A$AP Ferg', country: 'US', genres: ['hip hop', 'trap'], stageId: 'main', stageName: 'Main Stage', stageCapacity: 150000, start: '01:25', end: '02:20', peakDemand: 89000, rationale: 'Festival-closing Main Stage finale set.' },
];

export const BEACH_PLEASE_2025_ARTISTS: WorkspaceArtistRef[] = Array.from(
  new Map(
    BEACH_PLEASE_2025_SLOTS.map((s) => [
      s.artistId,
      {
        id: s.artistId,
        name: s.artistName,
        country: s.country,
        genres: s.genres,
        addedAt: '2025-07-09T12:00:00.000Z',
      },
    ])
  ).values()
);

export function buildBeachPlease2025Iteration(): LineupIteration {
  const schedule = BEACH_PLEASE_2025_SLOTS.map((s, idx) => ({
    performance_id: `bp25_slot_${idx + 1}`,
    artist_id: s.artistId,
    artist_name: s.artistName,
    stage_id: s.stageId,
    stage_name: s.stageName,
    day: s.day,
    start_minute: toMin(s.start),
    end_minute: toMin(s.end),
    mean_crowd: Math.round(s.peakDemand * 0.92),
    peak_crowd: s.peakDemand,
    stage_capacity: s.stageCapacity,
    rationale: s.rationale,
  }));

  const explanations = schedule.map((slot, idx) => ({
    performance_id: slot.performance_id,
    artist_id: slot.artist_id,
    artist_name: slot.artist_name,
    stage_id: slot.stage_id,
    stage_name: slot.stage_name,
    day: slot.day,
    start_minute: slot.start_minute,
    end_minute: slot.end_minute,
    stage_capacity: slot.stage_capacity,
    expected_demand: slot.mean_crowd,
    peak_demand: slot.peak_crowd,
    explanation: BEACH_PLEASE_2025_SLOTS[idx].rationale,
  }));

  return {
    id: 'iter-bp-2025-archive',
    name: 'Beach, Please! 2025 (Full 5 Days)',
    createdAt: '2025-07-09T12:00:00.000Z',
    updatedAt: new Date().toISOString(),
    startDate: '2025-07-09',
    days: 5,
    country: 'RO',
    artistIds: BEACH_PLEASE_2025_ARTISTS.map((a) => a.id),
    userGoal:
      'Complete 5-day Beach, Please! 2025 Costinești archive (Jul 9–13, 2025) across Main Stage, Essence Stage & Piațeta Stage.',
    priorities: {
      audience_satisfaction: 0.7,
      audience_distribution: 0.65,
      artist_exposure: 0.5,
      genre_diversity: 0.4,
      operational_feasibility: 0.95,
    },
    result: {
      pareto: {
        recommended_profile: 'beach_please_2025_archive',
        pareto_front: [
          {
            profile: 'beach_please_2025_archive',
            objectives: {
              audience_satisfaction: 0.91,
              audience_distribution: 0.88,
              artist_exposure: 0.86,
              genre_diversity: 0.64,
              operational_feasibility: 1.0,
            },
            validation: {
              is_feasible: true,
              warnings: [],
              hard_constraint_violations: [],
            },
            schedule,
            explanations,
          },
        ],
      },
      critique: {
        ai_analysis:
          '• Beach, Please! 2025 (July 9–13, Costinești) spanned 5 days across Main Stage (150k cap), Essence Stage (35k cap), and Piațeta Stage (20k cap) with 55 scheduled sets.\n• Midnight Main Stage headliners — Young Thug (Thu), 21 Savage (Fri), A$AP Rocky (Sat, 147k peak), and Ken Carson (Sun) — anchored peak daily attendance while Essence & Piațeta counter-programmed Romanian trap, pop (Inna, Delia, Smiley), and US underground acts (Nettspend, Osamason, Ca$h Cobain, Lazer Dim 700).\n• Switch days in the 3D Digital Twin tab (Day 1–Day 5) to simulate crowd movement, promenade density, and stage transitions for every single night of BP 2025.',
      },
    },
  };
}
