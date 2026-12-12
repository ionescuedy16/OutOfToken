# BundleForge Idea Filter

Workflow-ul evaluează câte o idee din orice workspace BundleForge. Câmpurile din fișa ideii conțin fapte declarate sau verificate de un reviewer. CanvasGate aplică regulile tipizate și înregistrează ramura care a ales verdictul.

## Rulare în CanvasGate Studio

Din acest director, rulează `python run_studio.py` și deschide [CanvasGate Studio](http://127.0.0.1:8875/).
Workflow-ul `BundleForge Idea Filter.canvas` se deschide automat.
Înlocuiește exemplul din `input/idea.md` cu ideea ta și completează metadatele conform fișei de
[politică](context/BundleForge.md). Lasă necompletat un câmp pe care încă nu l-ai verificat.

În Studio, selectează **Simulation**, păstrează **Strict isolation**, setează **Max model attempts** la 0
și rulează. Panoul **Outputs** arată verdictul. Panoul **Decision** pentru ruta verdictului arată
edge-ul activ și gate-ul care a luat decizia.

| Verdict | Semnificație |
| --- | --- |
| `merge_existing` | Ideea completează un bundle existent, iar potrivirea a fost confirmată. |
| `create_bundle` | Există cel puțin o idee pending asociată și potrivirea a fost confirmată. |
| `pending` | Ideea a trecut verificările și încă nu are o potrivire. |
| `duplicate` | A fost confirmată o propunere echivalentă. |
| `rejected` | O verificare de scop, impact sau fezabilitate a eșuat explicit. |
| `needs_input` | Un câmp e lipsă, are un tip greșit, sau potrivirea încă nu a fost verificată. |

Workflow-ul emite un verdict și păstrează o urmă de audit în vault. Metadatele de potrivire sunt
intrări ale workflow-ului. În momentul integrării cu aplicația, BundleForge poate furniza acele
câmpuri și valida ID-urile față de workspace înainte de a persista o grupare.

## Verificare

Cu CanvasGate instalat sau cu checkout-ul de la `../.bundleforge/CanvasGate` disponibil:

```powershell
python test_workflow.py --report TEST_RESULTS.md
```

Raportul include zece cazuri pentru fiecare dintre cele cinci idei. Testele rulează motorul CanvasGate
offline și verifică verdictul unic, ramura activă, hashul politicii și păstrarea ideii originale.
