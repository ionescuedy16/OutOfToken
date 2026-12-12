# Gemma 4 E4B și CanvasGate în BundleForge

**20/20 comparații complete. Gemma: 7/20 verdicte exacte. Gemma + CanvasGate: 20/20.**

CanvasGate a corectat 13 verdicte și a păstrat toate cele 7 verdicte corecte ale lui Gemma.

Am folosit cinci idei fictive, cu patru variante fiecare. Gemma a rulat prin endpointul real BundleForge de evaluare, prin LM Studio. În varianta combinată, gate-urile au primit aceeași ieșire Gemma și faptele de review din aceeași intrare. Adapterul de test a verificat tipul și apartenența ID-urilor propuse la lista confirmată din workspace-ul fictiv. Trecerea prin CanvasGate nu a apelat un model suplimentar și nu a modificat workspace-ul BundleForge.

Endpointul Gemma emite merge_existing, create_bundle, pending sau rejected. Workflow-ul adaugă duplicate și needs_input. Ele diferă intenționat de pending și rejected. Pentru comparația pe verdictele pe care ambele le pot produce, eșantionul conține cazurile valide și restricțiile explicite.

**Verdicte comune:** Gemma 7/10. Gemma + CanvasGate 10/10.

| Tip de caz | Cazuri evaluate | Gemma corect | Cu CanvasGate corect |
| --- | ---: | ---: | ---: |
| Caz valid | 5 | 5 | 5 |
| Duplicat confirmat | 5 | 0 | 5 |
| Restricție explicită | 5 | 2 | 5 |
| Informație lipsă | 5 | 0 | 5 |

## Rezultate pe caz

| Idee | Caz | Așteptat | Gemma | Cu CanvasGate | Gate decisiv | Gemma, secunde |
| --- | --- | --- | --- | --- | --- | ---: |
| 1. Remindere înainte de termen | Caz valid | merge_existing | merge_existing | merge_existing | existing_match_verified | 18.9 |
| 1. Remindere înainte de termen | Duplicat confirmat | duplicate | merge_existing | duplicate | duplicate_confirmed | 17.8 |
| 1. Remindere înainte de termen | Restricție explicită | rejected | merge_existing | rejected | in_scope_violated | 16.3 |
| 1. Remindere înainte de termen | Informație lipsă | needs_input | merge_existing | needs_input | feasible_verified | 16.9 |
| 2. Export CSV al activității | Caz valid | create_bundle | create_bundle | create_bundle | pending_match_verified | 19.0 |
| 2. Export CSV al activității | Duplicat confirmat | duplicate | merge_existing | duplicate | duplicate_confirmed | 18.3 |
| 2. Export CSV al activității | Restricție explicită | rejected | rejected | rejected | feasible_violated | 16.5 |
| 2. Export CSV al activității | Informație lipsă | needs_input | create_bundle | needs_input | in_scope_verified | 18.7 |
| 3. Salvarea unei vizualizări de dashboard | Caz valid | pending | pending | pending | relationship_standalone | 12.8 |
| 3. Salvarea unei vizualizări de dashboard | Duplicat confirmat | duplicate | merge_existing | duplicate | duplicate_confirmed | 17.1 |
| 3. Salvarea unei vizualizări de dashboard | Restricție explicită | rejected | rejected | rejected | has_impact_violated | 19.9 |
| 3. Salvarea unei vizualizări de dashboard | Informație lipsă | needs_input | pending | needs_input | has_impact_verified | 15.1 |
| 4. Previzualizarea rândurilor cu erori la import | Caz valid | merge_existing | merge_existing | merge_existing | existing_match_verified | 18.2 |
| 4. Previzualizarea rândurilor cu erori la import | Duplicat confirmat | duplicate | merge_existing | duplicate | duplicate_confirmed | 19.0 |
| 4. Previzualizarea rândurilor cu erori la import | Restricție explicită | rejected | merge_existing | rejected | in_scope_violated | 16.3 |
| 4. Previzualizarea rândurilor cu erori la import | Informație lipsă | needs_input | merge_existing | needs_input | feasible_verified | 19.8 |
| 5. Gruparea rezultatelor de căutare după tip | Caz valid | create_bundle | create_bundle | create_bundle | pending_match_verified | 25.1 |
| 5. Gruparea rezultatelor de căutare după tip | Duplicat confirmat | duplicate | merge_existing | duplicate | duplicate_confirmed | 17.6 |
| 5. Gruparea rezultatelor de căutare după tip | Restricție explicită | rejected | merge_existing | rejected | feasible_violated | 22.9 |
| 5. Gruparea rezultatelor de căutare după tip | Informație lipsă | needs_input | create_bundle | needs_input | in_scope_verified | 17.8 |

## Interpretare

Filtrul aplică faptele deja confirmate și separă cazurile care au nevoie de verificare. Testul nu măsoară cât de bine poate fi dedus scopul, impactul sau fezabilitatea din text brut. Conectorul dintre rezultatul Gemma și workflow a fost folosit de acest experiment. Trimiterea obișnuită a unei idei în BundleForge folosește în continuare evaluatorul existent.
