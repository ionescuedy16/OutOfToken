# BundleForge și CanvasGate Studio

Raport tehnic și ghid de utilizare · 12 decembrie 2026

## Ce rezolvă împreună

**BundleForge** strânge propuneri într-un workspace, găsește idei înrudite și formează bundle-uri pentru roadmap. **CanvasGate Studio** definește și rulează regulile verificabile care spun ce se poate face cu o propunere. Un model precum **Gemma 4** interpretează formulări libere și sugerează potriviri. Motorul **CanvasGate** aplică reguli tipizate asupra faptelor confirmate. Un model mai mare, prin **Codex**, poate analiza separat unde s-ar potrivi o idee într-un repo și ce există deja acolo. [BundleForge](README.md) · [CanvasGate Studio](https://github.com/erikconst/CanvasGate/blob/1bb596f1f51e5e95e1c25ff06c8989466edf9b31/STUDIO.md)

| Componentă | Primește | Produce |
| --- | --- | --- |
| BundleForge | Ideea, workspace-ul, stack-ul și registrul de idei și bundle-uri | O idee în inbox, o asociere la un bundle, un draft nou sau o respingere |
| Gemma 4 | Textul ideii și candidații de potrivire din workspace | O acțiune propusă, ID-urile asociate, un scor și o justificare |
| CanvasGate | Fapte tipizate, relația propusă și verificarea potrivirii | Un verdict reproductibil și regula care l-a decis |
| Codex | O idee sau un bundle, plus documentație și cod din repo-ul țintă | O analiză de potrivire cu referințe la fișiere și componente reutilizabile |

## Cum funcționează BundleForge

1. **Workspace.** Definești produsul, domeniul și stack-ul. Propunerile, ideile în așteptare și bundle-urile sunt păstrate per workspace. Poți folosi aplicația pentru dezvoltare de produs, procese interne, conținut editorial sau feedback de la clienți.
2. **Trimitere.** O idee poate intra din **User Portal** sau **Idea Studio**. Aplicația trimite textul evaluatorului împreună cu bundle-urile și ideile în așteptare din workspace-ul activ.
3. **Evaluare.** Gemma propune `merge_existing`, `create_bundle`, `pending` sau `rejected`. BundleForge verifică ținta unui merge și reține la grupare ID-uri care corespund ideilor aflate în așteptare. Dacă evaluatorul live lipsește sau răspunsul lui e inutilizabil, simulatorul local își folosește regulile de text și de suprapunere.
4. **Verificare deterministă.** Aplicația rulează workflow-ul CanvasGate cu faptele confirmate pe care le are. Un exemplu este confirmarea unei potriviri prin ID. Informațiile de scop, impact și fezabilitate pot rămâne necompletate până la review. Rezultatul tipic în acel caz este `needs_input`.
5. **Destinație și vizibilitate.** În versiunea actuală, BundleForge aplică rezultatul evaluatorului, iar rezultatul CanvasGate se afișează ca verificare separată. Un bundle nou e un draft privat. Publicarea se controlează din Admin Console.
6. **Monitorizare.** **Admin Console → Monitor** arată cronologia reală, evaluatorul folosit, verdictul CanvasGate, regula decisivă și locația curentă a ideii. Un reviewer poate completa faptele și relansa gate-ul. Istoricul ideilor noi se păstrează în browser și se sincronizează între taburile aceleiași instanțe.

[Fluxul din aplicație](src/App.tsx) · [Evaluarea și fallback-ul](src/services/aiEngine.ts) · [Monitorizare](src/components/MonitorTab.tsx) · [Deschide BundleForge](http://localhost:5173/)

## Cum funcționează CanvasGate Studio

**CanvasGate Studio** este interfața care editează și inspectează workflow-uri. **CanvasGate** este motorul Python care le rulează. Un workflow `.canvas` este un graf de noduri și conexiuni. Nodurile pot încărca surse, selecta fragmente, verifica reguli, reuni ramuri, cere o analiză unui agent sau emite un rezultat. În filtrul BundleForge, verificările sunt locale și se execută cu zero apeluri la model.

| Element | Rol în practică |
| --- | --- |
| Nod de fișier | Încarcă fișa ideii sau nota de context din vault |
| `GATE: YAML_EQ` | Compară un câmp cu o valoare și cu tipul ei. Booleanul `true` și textul `"true"` sunt valori diferite |
| Conexiune `true` sau `false` | Trimite ideea pe ruta pentru rezultatul verificării |
| `JOIN: ANY` | Reunește rutele alternative care pot produce același verdict |
| `JOIN: ALL` | Așteaptă toate intrările necesare. În acest workflow, leagă ruta activă de nota de context înainte de ieșire |
| `OUTPUT` | Emite verdictul. Aplicația care a cerut verificarea decide cum actualizează datele |

În Studio, **Validate** verifică structura grafului. **Run** execută verificările. **Decision** arată ruta aleasă, iar **Inputs** arată ce a intrat în nod. Un run din Studio poate salva un snapshot cu graful și sursele folosite. **Replay** repetă acel run pe intrările păstrate, util pentru a explica o decizie sau a testa că aceeași regulă produce același rezultat. [Specificația nodurilor și a rutării](https://github.com/erikconst/CanvasGate/blob/1bb596f1f51e5e95e1c25ff06c8989466edf9b31/CANVASGATE.md#L42) · [Snapshots și replay](https://github.com/erikconst/CanvasGate/blob/1bb596f1f51e5e95e1c25ff06c8989466edf9b31/STUDIO.md#L69)

### Cum completezi o idee

În **CanvasGate Studio desktop → Open vault**, selectezi folderul `canvasgate-bundleforge` și deschizi **BundleForge Idea Filter**. În **Sources**, editezi `input/idea.md`. În BundleForge, poți face verificarea aceleiași idei direct din **Monitor**, folosind formularul de fapte confirmate. [Ghidul workflow-ului](canvasgate-bundleforge/README.md)

Exemplu pentru o platformă de suport, unde există deja o cerere în așteptare pentru istoricul conversațiilor.

```markdown
---
schema_version: 1
in_scope: true
has_impact: true
feasible: true
duplicate_confirmed: false
relationship: pending_ideas
match_verified: true
---

# Exportă istoricul unui tichet

Un coordonator de suport vrea să exporte cronologia unui tichet
ca să poată documenta o escaladare.
```

| Câmp | Cine îl stabilește și ce înseamnă |
| --- | --- |
| `schema_version` | Adapterul sau șablonul stabilește contractul. Filtrul curent așteaptă numărul `1` |
| `in_scope` | Reviewerul sau o regulă de produs confirmă că ideea servește workspace-ul |
| `has_impact` | Reviewerul confirmă că ideea răspunde unei probleme concrete |
| `feasible` | Reviewerul sau o verificare de sistem confirmă că ideea respectă constrângerile cunoscute |
| `duplicate_confirmed` | O comparație exactă ori un reviewer confirmă că propunerea repetă o idee existentă. `false` înseamnă că verificarea a fost făcută și ideea adaugă ceva |
| `relationship` | Gemma sau reviewerul propune `existing_bundle`, `pending_ideas` ori `standalone` |
| `match_verified` | Aplicația sau reviewerul verifică ținta. Pentru `pending_ideas`, cel puțin o idee asociată trebuie să fie încă în așteptare la momentul verificării |

**Lasă câmpul absent când faptul e necunoscut.** Un `false` explicit poate respinge ideea. Un câmp lipsă ori de tip greșit cere o clarificare. În exemplul de mai sus, după verificarea potrivirii, verdictul este `create_bundle`. În Studio poți rula cu **Simulation**, **Strict isolation**, **Max model attempts = 0** și fără commit. [Contractul de intrare și politica](canvasgate-bundleforge/context/BundleForge.md) · [Fișa de exemplu](canvasgate-bundleforge/input/idea.md)

| Verdict CanvasGate | Condiție |
| --- | --- |
| `merge_existing` | Verificările au trecut și ținta este un bundle existent confirmat |
| `create_bundle` | Verificările au trecut și există o idee pending asociată, confirmată |
| `pending` | Verificările au trecut și ideea e de sine stătătoare |
| `duplicate` | După verificări, propunerea a fost confirmată ca echivalentă cu ceva existent |
| `rejected` | Scopul, impactul sau fezabilitatea au eșuat explicit |
| `needs_input` | O verificare necesară nu poate fi decisă din datele furnizate |

## Cum se leagă în implementarea actuală

```mermaid
flowchart LR
  I["Idee + workspace"] --> E["Evaluator BundleForge"]
  E --> M["Gemma prin LM Studio sau simulator"]
  M --> P["Propunere + ID-uri verificate"]
  P --> C["CanvasGate · workflow determinist"]
  C --> V["Verdict + regulă în Monitor"]
  P --> B["Destinație în BundleForge"]
  B --> V
  B -. "review opțional" .-> R["Codex · potrivire în repo"]
```

**BundleForge rulează filtrul printr-un adapter Python local.** Adapterul pregătește o fișă temporară și execută același fișier `.canvas` disponibil în Studio. La trimiterea inițială, Gemma poate propune relația, iar BundleForge verifică ID-urile și poate identifica un duplicat textual exact. Judecata umană completează scopul, impactul și fezabilitatea când aceste fapte lipsesc. În Monitor se păstrează rezumatul deciziei și cronologia. O rulare lansată în Studio are propriul istoric și snapshot în vault. [Adapterul Python](canvasgate-bundleforge/review_idea.py) · [Punctele de intrare locale](vite.config.ts) · [Istoricul din BundleForge](src/services/ideaMonitor.ts)

**MCP are un rol diferit.** Connectorul `canvasgate-studio` permite unui client Codex să listeze și să valideze workflow-urile, să ceară simulări și să citească rezultate din vault-ul deschis în aplicația desktop. Se folosește când lucrezi cu Studio din Codex. Integrarea BundleForge cu filtrul folosește adapterul Python. [Ghidul MCP CanvasGate](https://github.com/erikconst/CanvasGate/blob/1bb596f1f51e5e95e1c25ff06c8989466edf9b31/canvasgate/MCP_USER_GUIDE.md)

**Analiza de repo are propriul flux.** În BundleForge, **CanvasGate Fit Review** este configurația demonstrativă care compară ideea cu repo-ul CanvasGate Studio și citează fișierele relevante. Pentru un alt produs, echivalentul este un reviewer care citește documentația și codul acelui produs. Verdictul de acceptare rămâne responsabilitatea regulilor și a aplicației. [Analiza de repo cu Codex](server/canvasGateReview.ts)

## Cum îl aplici la alt proiect

1. **Definește politica produsului.** Precizează ce intră în scop, ce impact contează, ce ar face o propunere incompatibilă și cine confirmă aceste fapte. Păstrează regulile în fișiere versionate. CrowdOS este un exemplu de workspace posibil. Aceeași schemă funcționează cu un alt brief și alt registru de propuneri.
2. **Leagă datele reale.** Furnizează ID-urile bundle-urilor și ideilor pending din aplicația ta. Verifică ID-urile în workspace-ul corect înainte de aplicare. Alege ce se poate verifica prin cod, cum ar fi existența ID-ului, și ce trebuie să confirme o persoană, cum ar fi faptul că două idei adaugă același lucru.
3. **Adaptează graful când se schimbă regula.** Dacă modifici doar descrierea din nota de context, gate-urile rămân cele definite în `.canvas`. Pentru o cerință nouă, adaugă câmpul în contract, predicatul în graf, ramurile pentru rezultat și testele care arată cum se comportă valori corecte, lipsă sau invalide.
4. **Alege punctul de integrare.** Poți rula manual în Studio, poți lansa motorul Python dintr-un backend sau poți folosi MCP pentru a inspecta și simula dintr-un agent. Aplicația gazdă înregistrează verdictul, motivul, versiunea politicii și ce efect a aplicat.
5. **Stabilește cine aplică decizia.** În varianta de monitorizare, CanvasGate oferă o verificare separată, ca în BundleForge acum. Dacă vrei să fie verificarea obligatorie înainte de scriere, configurezi backendul să aplice merge sau creare doar după verdictul permis. `needs_input` merge în coada de review. `duplicate` leagă de elementul confirmat. `rejected` păstrează motivul în istoric. Revalidează ID-urile la salvare, ca să tratezi schimbările făcute între evaluare și aplicare.
6. **Verifică pe exemple reprezentative.** Folosește cazuri pe care echipa le-a etichetat, apoi replay pentru a reproduce un verdict. Măsoară separat calitatea potrivirilor propuse de model, aplicarea regulilor și efectul final din aplicație.

| Proiect | Ce grupează BundleForge | Ce poate controla CanvasGate |
| --- | --- | --- |
| Aplicație SaaS | Cereri de funcții și îmbunătățiri | Apartenența la roadmap, impactul verificat și asocierea la un bundle valid |
| Platformă de suport | Probleme repetitive și propuneri ale clienților | Dovezile din tichete, păstrarea scopului de suport și deduplicarea în același produs |
| Platformă de evenimente | Cereri despre planificare, program sau comunicare | Politica surselor, limitele declarate ale simulărilor și aprobarea înainte de schimbări de program |
| Flux editorial | Idei de articole, materiale și campanii | Prezența brief-ului, drepturile asupra surselor și aprobarea înainte de publicare |

Pentru o implementare partajată, folosește un backend cu autentificare și un registru persistent pentru idei, joburi și rezultate. Soluția actuală folosește API-uri Vite locale pentru dezvoltare și stocare în browser pentru workshop. O implementare de echipă poate transmite evenimentele din backend către toate sesiunile autorizate. [Configurarea actuală](README.md)

## Ce am verificat

| Test | Rezultat | Ce acoperă |
| --- | --- | --- |
| Filtru CanvasGate | **50/50** | Cinci idei și zece cazuri pe idee. Verifică verdictul unic, ramura activă, hashul sursei și păstrarea fișei inițiale |
| Evaluare comparativă | **20 de cazuri** | Gemma singură a avut **7/20** verdicte exacte, iar Gemma cu CanvasGate **20/20** pe datele de test. Pentru verdictele comune, rezultatul a fost **7/10 → 10/10** |
| Integrare Studio prin MCP | **Rulare completă** | Workflow-ul a fost listat, validat și simulat prin MCP. Exemplul a emis `create_bundle` cu zero apeluri la model |
| Monitor în BundleForge | **Verificat în două taburi** | Am observat trecerea prin evaluare și CanvasGate, am relansat gate-ul cu fapte confirmate și am verificat istoricul după refresh |

Rezultatul comparativ măsoară aplicarea regulilor pe fapte furnizate. Două dintre ieșiri, `duplicate` și `needs_input`, sunt disponibile în CanvasGate. Scorul comun izolează cazurile pe care le pot clasifica ambele variante. Pentru un proiect nou, măsoară deducerea faptelor și relevanța potrivirilor pe idei reale, etichetate de echipa care cunoaște domeniul. [50 de teste deterministe](canvasgate-bundleforge/TEST_RESULTS.md) · [Raport Gemma și CanvasGate](canvasgate-bundleforge/RAPORT_GEMMA_CANVASGATE.md) · [Testele în BundleForge](http://localhost:5173/?view=tests)

## Rulare locală fără LM Studio

BundleForge rămâne disponibil pe portul `5173`. Cu LM Studio oprit, o cerere către modelul local trece pe evaluatorul de rezervă. Workflow-ul determinist din CanvasGate continuă să funcționeze cu Python și zero apeluri la model. Pentru o validare din interfață, trimite o idee în BundleForge și urmărește **Monitor**. Pentru a testa doar regulile, deschide workflow-ul în Studio și pornește **Simulation** cu **Max model attempts = 0**. [Deschide Monitor](http://localhost:5173/?view=monitor) · [Instrucțiunile de rulare](canvasgate-bundleforge/README.md)
