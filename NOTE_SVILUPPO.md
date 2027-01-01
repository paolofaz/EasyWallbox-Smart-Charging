
## 24 novembre 2026 — prova 09:23–09:52 e correzione archivio RC5

### Dati della prova reale
- Diario decisions_2026-11-24(1).jsonl, 255 eventi della versione 1.0.0rc4. Auto Kia EV3, target iniziale 80%, poi 90%, SOC misurato 80→80,5% prima dello scollegamento. L'utente riferisce circa 81% dopo la lettura cloud: il diario termina prima della sua reimpostazione a 80%.
- NORMAL 4 kW, LIMITED 2,2 kW alle 09:31:42 con 1,94 kW casa, conferma 09:31:45; NORMAL 4 kW alle 09:46:50, conferma 09:46:54. Protezione DPM e anti-oscillazione coerenti; nessun cambiamento alle soglie.
- Il controller riconosce 'session_close / cable_unplugged' alle 09:52:04. La card utente non mostrava il record, ma il diario RC4 NON registra eventi archivio: il file non permette di distinguere fra contatori mancanti, record non scritto o risposta UI già caricata.

### Debolezze identificate nell'archivio RC4
- `_pair()` richiedeva due letture recenti con scarto timestamp massimo 4 s. HA può aggiornare i due sensori in eventi diversi e lo stato_changed non è emesso a ogni report identico; nessuna coppia accettata significa archivio vuoto anche con ricarica reale.
- La logica precedente sommava i segmenti solo al reset simultaneo dei due contatori, scartando le discese di uno solo.
- La card `_loaded` richiedeva apertura o click 'Aggiorna': una riga realmente salvata poteva non comparire sul dashboard già aperto.
- Sono possibili ulteriori cause specifiche della prova: mappature opzionali `Session Energy`/`Session Duration` mancanti dopo un aggiornamento, sensori `unavailable` o durata/energia effettiva sotto soglia. Non affermiamo una causa certa per la sessione 09:23→09:52 senza `.storage` o nuovi log dell'archivio.

### Correzione su main per RC5
- Contatori ora indipendenti: accumulano il delta reale di energia e minuti di ciascun sensor, con salvataggio dei progressivi in `.storage`, senza sincronizzazione forzata dei timestamp.
- Reset di un contatore non azzera l'altro; recupero dei progressivi dell'attiva salvati in RC4, senza attribuire l'intero contatore nonzero preesistente alla nuova sessione (conserva solo incrementi osservati e marca 'partial_observed').
- Salvataggio sempre e solo dopo distacco fisico verificato, con soglie minime di energia/durata; nessun comando BLE aggiunto.
- Nuovi eventi JSONL 'archive_configured_at_start' e 'verified_unplug_archive_status' con enabled, active, progressivi, stato sensori e risultato; pagina WebSocket aggiunge archive_status e la card rende visibile eventuale scarto per contatori insufficienti.
- Card aggiornata automaticamente dalla sola API read-only, massimo ogni 30 s quando HA le passa uno stato, mantenendo il pulsante Aggiorna.
- Test per timestamp indipendenti, reset solo kWh, contatori iniziali nonzero e motivazione dell'archivio disabilitato, oltre a tutti i test esistenti. Richiesto collaudo su Home Assistant: ricarica >0,2 kWh, distacco del cavo, verifica riga e conferma che nessuna riga compaia durante Pause.

### Pubblicazione RC5
- Candidate solo per collaudo reale, non 1.0.0 stabile. Dopo quality gate completo, pubblicazione prerelease `v1.0.0rc5` dal commit di release. Nessuna modifica ESPHome e nessun comando DPM numerico.
- La precedente RC4 può mostrare storico vuoto per cache e/o per mancati accoppiamenti di contatori; non possiamo distinguerli nel diario RC4. La RC5 include la diagnostica necessaria.

### Limitazioni e rollback
- La sessione del 24/11, se non archiviata da RC4, non può essere recuperata con accuratezza dal solo diario delle decisioni. Il recupero dei record precedenti non è garantito.
- Continuità durante distacco e nuovo collegamento interamente in BLE offline non dimostrabile: conservare marca di qualità parziale, non attribuire a un'auto non identificata dati inventati.
- Non toccati firmware ESPHome, Start-Stop, DPM numerico, ETA e policy NORMAL/LIMITED. Per rollback restare su versione RC4/0.9.2b1 con rispettive mappature, tenendo conto della diversa semantica Charge Enabled; meglio backup .storage prima dell'aggiornamento.

# NOTE SVILUPPO — EasyWallbox Smart Charging

## 24 novembre 2026 — preparazione 1.0 release candidate

### Fonte
Analizzati `decisions_2026-11-23(5).jsonl` e `decisions_2026-11-24.jsonl` della ricarica reale Kia EV3 (47→80% circa, fine intorno alle 04:20). Confermati due cicli LIMITED→NORMAL nella seconda parte della notte. DPM resta proprietario del controllo rapido. Non si modificano soglie, tempi o livelli della policy in questa revisione.

### Correzione 1: storico sessioni
- Un record **solo** dopo `Car Connected=OFF` con evidenza `Cable Unplugged` e `Charging=OFF`, mentre BLE è valido.
- Nessun record al reset con cavo ancora collegato, né in `Pause`.
- Somma persistente dei segmenti di contatori `Session Energy` e `Session Duration` tramite .storage; durata in ore/minuti in interfaccia.
- Riconoscimento automobile solo da profilo identificato dal controller; se non verificato, `Non identificata`. Identità conflittuali non assegnate.
- BLE perso / riavvio HA non archivia né azzera progressi. Marca la qualità dell'osservazione `partial_observed` se c'è stata discontinuità.
- Ignora i vecchi frammenti creati dalla beta da un reset senza prova fisica di completamento. Non tenta di inventare/conciliare l'energia del 23/11: l'utente ha autorizzato a rinunciarvi.
- Rischio aperto: se la wallbox è stata scollegata e un'altra auto ricollegata *interamente* durante una perdita BLE non osservata, la continuità non è dimostrabile. Non si devono dedurre sessioni certe da dati incompleti. Verificare questo caso sul campo.

### Correzione 2: potenza contrattuale vs DPM fisico
- La vecchia chiave interna `expected_dpm_kw` diventa visivamente **Potenza massima contrattuale** (*Contracted power limit*). Rimane per la compatibilità con le installazioni e viene usata **soltanto** per pianificatore/stabilizzatore.
- La lettura numerica `Limit house power set -DPM-` viene rimossa dai sette ruoli ESPHome richiesti. Il nuovo ruolo obbligatorio è `Charge Enabled`, conferma indipendente che il DPM fisico è a zero o positivo, ottenuta dal firmware.
- Smart Charging non imposta né ripristina mai il valore numerico del DPM. Quando previsto dalle funzioni esistenti invia solo `switch.turn_on` / `switch.turn_off` a `Start-Stop`; ESPHome resta proprietario del ripristino del proprio ultimo valore positivo e dei suoi fallback.
- Il controller richiede una lettura *successiva* al comando per confermare `Charge Enabled`, oltre ai controlli su BLE, cavo, telemetria e Shelly dove previsti.
- **Aggiornamento HA**: dopo passaggio da 0.9.x occorre associare il nuovo `Charge Enabled` in Opzioni → Wallbox; senza questa associazione il controller non viene avviato. Non dedurre entity_id.

### Collaudo richiesto prima di 1.0 stabile
1. Unit test Python 3.12/3.13: reset contatori in momenti diversi, più segmenti, stale al replug, pausa, riavvio e perdita BLE, archivio unico a unplug; vecchi record senza prova scartati.
2. Runtime Home Assistant 2026.11.1, Hassfest, HACS validation.
3. Test reale: DPM fisico 4,6 kW, valore contrattuale 4,4 kW, auto 4 kW, `Charge Enabled` valido; Start-Stop con conferma ON/OFF. **Verificare fallback `dpm_default` ESPHome, presente sul firmware pubblico a 6 kW**, prima di utilizzare Start/Stop reale con il nuovo DPM.
4. Controllare il distacco reale e la somma dello storico; recupero dopo spegnimento HA/BLE.
5. Rollback: ripristinare 0.9.2b1 e impostare il DPM effettivo e il DPM atteso al medesimo valore prima di riabilitare il controllo automatico.

### Aggiornamento ETA richiesto per la 1.0 (24/11)
- La proposta di Claude è stata adottata e resa più prudente: un solo rate domestico su un'ora proiettava il forno acceso su tutta la notte e talvolta spariva.
- Doppio regime: P_libera = mediana di almeno 20 campioni EV in NORMAL con casa ≤0,3 kW; ripiego provvisorio min(0,96 × base, potenza contrattuale - 0,2 kW). P_ora = Shelly EV ultimi 10 minuti, comprese pause; usata solo nei primi 30 minuti del futuro, poi P_libera.
- Energia residua: coefficiente kWh/% SOC appreso solo nella sessione e soltanto dopo almeno 5 punti SOC con Shelly continuo, esclusi gap e outlier, variazione massima ±15% rispetto al profilo. Nessun apprendimento permanente dopo una singola notte.
- Previsione in blocchi di 10 minuti, variazioni ordinarie limitate a ±15 minuti. Cambio auto, target o base ricomincia la previsione. Attributi diagnostici: qualità, potenza libera, recente e orario teorico a potenza libera.
- NON toccati il modello prudente estimate_ac_kw, il margine di partenza, il budget LIMIT, i comandi BLE né le soglie STRONG/MODERATE/quiet.
- Test dedicati di forecast e controller; replay iniziale mostra meno picchi durante carichi forti, ma nelle prime ore le previsoni restano incerte e i numeri di Claude non sono prova generale. Necessario il collaudo reale.
### Non introdotto in questa revisione
- Modifica manuale della potenza mentre è in LIMITED: criticità riconosciuta, non cambiata.
- ETA: restano rinviate l'analisi dei carichi per fascia oraria e la calibrazione persistente per automobile: servono più sessioni valide.
- Margine falsamente urgente dopo carichi domestici e margine ignoto dopo riavvio: da testare offline prima di modificare la policy.
- Nessun cambiamento al firmware ESPHome né a soglie STRONG/MODERATE/quiet di 15 minuti.

### Esito qualità automatica in preparazione RC3
- Una esecuzione completa del gate su main (commit 83008fb8cd674659120e55b1845ed98814befce1) ha superato Python 3.12/3.13, Home Assistant runtime, Hassfest e HACS; commit successivo ha corretto l'arrotondamento ETA vicino alla fine.
- Aggiunti test per campioni liberi esclusivamente in NORMAL, pause a zero potenza, apprendimento SOC senza gap, stima temporizzata e carichi temporanei.
- Il gate di pubblicazione deve nuovamente riuscire sul commit di release finale; nessun tag pubblico significa pubblicazione non dimostrata.
- Risultati di replay: nelle prime ore la stima può restare troppo ottimista poiché i futuri carichi e la vera energia AC/SOC non sono noti. Non assimilare il test offline di Claude a convalida generale.
### Correzione RC4 — archiviazione dopo ore in attesa del distacco
- Verificato che il firmware emette BLE Connection quando si connette, senza obbligo di ripubblicare lo stesso ON ogni due minuti. Anche Charging=OFF può essere invariato dalla fine della ricarica (es. 04:20) fino al distacco fisico (es. 08:30).
- Nella RC3 la verifica di freschezza a 2 minuti per questi stati stabili rischiava di scambiare una connessione sana per BLE offline, impedendo il salvataggio finale. In RC4 gli stati BLE/cavo/Charging della stessa epoca possono rimanere stabili; i contatori numerici continuano a richiedere letture sincronizzate recenti e il distacco necessita Charge State Cable Unplugged.
- Aggiunto test che invecchia artificialmente il timestamp dei flag di 4 ore e verifica che la ricarica sia archiviata una sola volta quando il cavo viene davvero scollegato.
- La release v1.0.0rc3 e stata pubblicata, ma va considerata superata: il prossimo candidato consigliato e v1.0.0rc4, solo dopo quality gate completo. Il collaudo fisico resta necessario.
### Stato
Implementazione su main autorizzata per questa occasione dall'utente. Verifica completa in corso; non dichiarare stabile fino ai test automatici e alla prova sul campo.

### Pubblicazione condizionata 1.0.0rc4 con ETA informativa
Tag previsto: `v1.0.0rc4`, prerelease. La GitHub Action `publish-rc` pubblica **solo se** hanno successo test Python (3.12 e 3.13), Home Assistant 2026.11.1, Hassfest e HACS. La pubblicazione non è una prova di funzionamento reale del DPM né di una sessione archiviata dalla wallbox; resta obbligatorio il collaudo fisico prima di chiamare la versione stabile.

**RC4 trigger:** commit con messaggio di release finale e gate automatico; eventuale tag pubblicato soltanto dopo tutti i quality checks. Nessun aggiornamento al firmware ESPHome. La nuova ETA a due regimi è stata ora implementata su main, ma non è ancora collaudata sul campo.

## RC5 — gate finale di pubblicazione
Il commit di release avvia nuovamente 276 test automatici (Python 3.12/3.13), Hassfest, HACS e runtime HA 2026.11.1. La prerelease viene pubblicata esclusivamente se tutti i job passano. La prova fisica del salvataggio dopo il distacco rimane da eseguire.

## 24 novembre 2026 — 1.0.0, archivio su cumulativi firmware ESPHome

- Autorizzata pubblicazione stabile 1.0.0 su main, senza RC. Il firmware di riferimento è Easywallbox---Esphome, commit cb3a802968286b21a83a2b22d6d21c314f202c0c (contatori pubblici cumulativi, reset dopo 60s di distacco confermato o 5 minuti senza telemetria dopo distacco già osservato). Non modificato il repository firmware.
- SessionArchive non calcola più delta o segmenti: conserva gli ultimi valori assoluti kWh/min, identificazione veicolo ed evidenza del distacco. Chiusura solo alla coppia di zeri valida dopo distacco, non al primo cable OFF. Una sola pubblicazione a zero non cancella la precedente lettura. Replug con totali ancora positivi annulla la chiusura. Perdita BLE da collegato non chiude; fallback accetta gli zeri ESPHome anche con BLE offline se c'era evidenza del distacco.
- Salvati data del distacco osservato e data del reset; qualità parziale per discontinuità o timeout. Nessun timer HA parallelo e nessun comando o sensore BLE aggiuntivo. Restano le soglie di archiviazione 0,2 kWh e 2 minuti.
- Persistenza con la chiave precedente e snapshot di sessione/righe nello stesso documento. Mantenute le righe completate valide; scartati i frammenti beta da reset grezzo; non migrato l'accumulatore RC5 ancora aperto (i nuovi valori hanno diversa semantica e sommarli sarebbe rischioso). Aggiornare con cavo scollegato e cumulativi a zero, backup HA prima. Eventuali discontinuità non osservabili non vengono ricostruite.
- Corretto il listener dell'archivio con @callback per eseguire aggiornamenti, task di salvataggio e notifiche nel loop HA. La mancanza del decoratore nelle versioni precedenti era una causa plausibile, non dimostrata, delle mancate registrazioni. Aggiunta prova nel vero HA Core: eventi di stato, primo unplug senza riga, reset indipendenti, archivio 5,2 kWh/83 min e persistenza dopo reload.
- Diagnostica firmware_session_closed e awaiting_firmware_reset, card aggiornata e cache bust versione 1.0.0. README descrive migrazione, semantica e rollback.
- ETA, margine prudente, controllo Start-Stop/Charge Enabled, gestione DPM e algoritmo NORMAL/LIMITED restano invariati rispetto alla RC5. Nessuna nuova funzione elettrica.
- Limite aperto: se HA perde completamente il distacco e l'azzeramento prima del nuovo collegamento, non esiste identificativo persistente della sessione chiusa nel firmware per recuperarla senza ambiguità. La perdita BLE o un reboot non provano l'effettivo scollegamento; eventuali progressivi anomali non vengono sommati. La precisione reale dei contatori ESPHome e i riavvii fisici richiedono ancora collaudo.
- Quality gate per 1.0.0: suite Python 3.12/3.13, Hassfest, HACS e HA Core 2026.11.1. Il job di pubblicazione stabile parte solo dal commit di release dopo tutti i controlli. Non dichiarare collaudato ciò che è stato soltanto simulato.

- Verifica completa del commit ee2c9c57880e79d0c6af435a4f242f17cb8b3573: Ran 277 tests in 4.558s; Python 3.12 e 3.13, HA Core, Hassfest e HACS superati. Il commit di pubblicazione ripete tutti i controlli prima di creare v1.0.0 come release stabile. Nessun flash o test su wallbox reale effettuato da questa sessione.

## 29/11/2026 — 1.0.2: precisione numerica del limite EV confermato

- Evidenza dal diario della ricarica reale: alle 18:59:34 il comando 1,4 kW viene confermato con valore ESPHome float32 1.39999997615814. La guardia stretta `current_kw >= MIN_KW` respinge le osservazioni successive come `invalid_session_or_source`, mantenendo LIMITED.
- Correzione circoscritta al confronto del limite EV confermato: tolleranza di 1e-6 kW (0,001 W). Il minimo nominale, tutti i timer e tutte le soglie della policy restano invariati. Nessuna modifica firmware, ETA, margine, archivio o comandi.
- I confronti del planner sui valori di potenza misurata e quelli sui limiti configurati restano invariati: non equiparare una misura realmente inferiore al minimo a un setpoint nominale.
- Aggiunti test di regressione: readback reale a 1,4 kW, permanenza in LIMITED prima dei 15 minuti osservati, ritorno a NORMAL e rifiuto di valori effettivamente inferiori, mancanti o non finiti.
- Pubblicazione subordinata al quality gate esistente. Nuova prova fisica ancora da eseguire; nessun esito CI anticipato.
- Primo quality gate della 1.0.2: 280 test, due fallimenti dovuti esclusivamente alle asserzioni di versione ancora ferme a 1.0.1 in test_lovelace_resource.py e test_structure.py; nuovi test di regressione superati. HA runtime, Hassfest e HACS superati. Allineate le due asserzioni alla 1.0.2 senza modificare la logica o indebolire i controlli; ripetere il quality gate completo prima della pubblicazione.

## 29/11/2026 — 1.0.3: ripresa esplicita Manuale → Automatica

- Su richiesta: con cavo collegato, il ritorno esplicito in Automatica abbandona la precedente proprietà del limite EV e ricrea lo stato NORMAL tramite il percorso ordinario di inizializzazione dell'attuatore. Le finestre di pressione/quiete e il budget diagnostico ripartono senza evidenza precedente. La potenza desiderata della sessione, le preferenze SOC/partenza, l'identità fisica, l'ETA e l'energia osservata rimangono invariati.
- Passando a Manuale non si inviano comandi e si rinuncia alla proprietà automatica del limite; eventuali comandi già inviati devono comunque essere confermati. Il ritorno in Automatica non scavalca un ACK pendente, tentativi irrisolti, review di riavvio, pausa esplicita, disabilitazione del controllo o altri blocchi. Si può ritirare soltanto external_ev_limit_change con il passaggio esplicito Manuale → Automatica. Un limite cambiato mentre si resta in Automatica continua a essere bloccato.
- Una preferenza salvata in Manuale resta soggetta alla normale riconciliazione dopo riavvio, senza rivendicare il vecchio limite EV. Stessi gate di BLE/DPM/Shelly, verifica range e conferma post-comando; niente nuovi comandi Start/Stop durante carica attiva. Invariata la logica preesistente per Manuale → Automatica a carica ferma.
- Non toccati firmware, SessionArchive, contatori assoluti ESPHome, chiavi storage o confini fisici della sessione. Regressione combinata: passaggi modalità durante carica, riacquisizione a 4 kW, stessa sessione e una sola riga archivio dopo distacco/reset con totali interi.
- Aggiunti test per limite già allineato, readback discordante, blocchi selettivi, ACK in Manuale, comandi irrisolti e modifica esterna senza handover. Quality gate completo prima della pubblicazione; prova reale ancora da eseguire.

## 29/11/2026 — 1.0.4: chiusura Stop SOC e cambio automobile

- Evidenza reale: Fiat scollegata alle 21:53:20, archivio chiuso alle 21:54:30, Kia collegata alle 21:56:50. Dopo 210 s il controller contava un solo report HA di Cable Unplugged e restava bloccato; lo Stop SOC persistente impediva identificazione e stabilizzazione della Kia dopo riavvio.
- Conservati 69 s di stato 3 e cavo OFF continui, BLE disponibile e watchdog AD se mappato. Firmware già invalida Charge State e Car Connected su perdita BLE/AD; non serve un secondo evento HA identico. Il marker di continuità, perdita BLE, telemetria non valida o stato contraddittorio interrompono la prova. Nessun polling aggiuntivo; ascolto anche Telemetry Fresh.
- Distacco verificato dopo Stop SOC: chiusura proprietà logica e predisposizione standby ON senza un secondo periodo di 69 s. Il comando ON resta nel percorso esistente: cavo OFF, Charging OFF, Shelly EV sotto 30 W fresco, Charge Enabled e switch OFF, nessun altro blocco/pausa, conferma indipendente. Non si autorizza ON con un veicolo collegato.
- Recupero della 1.0.3 durante carica già attiva: solo con latch datato, riga firmware di chiusura fisica della precedente auto successiva allo stop e precedente alla nuova connessione, marker cambiato, dati coerenti e DPM già ON. Ritiro logico senza comando Start/Stop; nessun tentativo irrisolto o fence cancellato. Se la prova non c'è, avviso esplicito, non dichiarare carica terminata durante carica verificata. Senza archivio il normale distacco continua a funzionare.
- Test di regressione Fiat→Kia senza archivio, report identico assente, perdita watchdog/BLE, recupero latch persistente con prova archivio, rifiuto senza prova. HA runtime riproduce il distacco senza secondo report. Firmware, modulo archivio, contatori, stabilizzatore, ETA invariati. Quality gate prima della release; verifica fisica ancora da eseguire.

## 07/12/2026 — collaudo sul campo 1.0.4 e sospensione dello sviluppo

### Esito verificato e decisioni
- Il recupero del precedente Stop SOC durante la carica Kia del 29/11 è riuscito con prova dello storico firmware, senza nuovo Start-Stop. Il 07/12, nel normale distacco Fiat dopo Stop SOC, `physical_unplug_verification_pending` alle 08:43:47 e `soc_stop_retired_on_verified_unplug` alle 08:44:56 con `observed_ad_reports=1`: confermata sul campo la correzione dei 69 s. Archivio: 23,6 kWh, 383 min, qualità non parziale; `firmware_session_closed` alle 08:44:57, history_count=3. Standby ON confermato alle 08:45:02, Charging OFF e Shelly EV 4,6 W. Non serve un riavvio per questa sequenza. Non estendere il risultato a blackout prolungati o a un successivo collegamento non ancora osservato.
- La 1.0.4 resta la release stabile di riferimento. Nessuna modifica a firmware, policy, soglie, ETA, archivio, protezioni, configurazione o cadenza dei refresh. Non pianificare una nuova release in assenza di evidenze.
- Obiettivo ribadito dall'utente: DPM hardware attivo e responsabile del controllo rapido; raggiungere il target entro la partenza quando fisicamente possibile; limitare le modulazioni ripetute del DPM quando il margine lo consente, privilegiando la massima potenza utile compatibile con stabilità ed efficienza. Non appiattire la ricarica a scapito della velocità senza beneficio documentato. Maggiore rendimento a potenze più alte è un'ipotesi da verificare sulle auto, non una legge universale.
- Log dettagliati mantenuti per il collaudo; l'utente li disabiliterà quando non serviranno più. Nessun lavoro su compressione, campionamento o isteresi delle ragioni diagnostiche. Refresh Fiat: mantenere intervallo attuale, nessun refresh aggiuntivo basato sull'ETA; accettato il possibile piccolo superamento del target (1–2 punti SOC), senza autorizzare stop su stime o dati non freschi.

### TODO di osservazione — prossime ricariche, riesame 12–13 dicembre 2026
- [ ] Confrontare NORMAL/LIMITED su più sessioni di entrambe le auto, per fasce di carico domestico comparabili: frequenza e ampiezza delle variazioni EV misurate, pause DPM osservabili, numero di comandi e tempo trascorso con cap. Il polling non permette di contare tutti gli interventi fisici DPM.
- [ ] Stimare la potenza e l'energia eventualmente differite dal cap con grandezze omogenee (potenza reale libera e limitata, tensione/corrente se disponibili), distinguere misure da controfattuali. `spent_budget_kwh` è diagnostico, non sottrarre due volte il costo dal margine. Nessuna sostituzione diretta del setpoint nominale con potenza misurata nella policy.
- [ ] Verificare in particolare se il cap moderato riduce realmente la variabilità a sufficienza rispetto al costo in tempo/energia; confrontare anche carichi più sostenuti e ripetuti. Tenere invariati 10 min su 12, 15 min di quiete e altri gate fino a evidenza ripetuta; non aggiungere un secondo campione sulla base del solo episodio delle 20:01 (carico tornato intermittente).
- [ ] Consolidare kWh AC/punto SOC, rendimenti apparenti e qualità SOC per auto usando intervalli sincronizzati e senza gap; non dedurre efficienza DC certa da SOC e capacità ipotizzata. Valutare offline ETA cumulativa, finestra mobile e ibrida solo su più sessioni, con replay causale; tenere separato il margine prudente e non usare l'ETA come autorizzazione allo Stop.
- [ ] Osservare una successiva connessione auto dopo lo standby ON e il normale salvataggio storico; nessuna prova artificiale vicino a una partenza. Riavvii/blackout prolungati restano scenari da consolidare se si verificano in condizioni sicure.

Queste sono verifiche e ipotesi, non un piano di implementazione approvato. Riesame dopo nuovi diari; modifiche future solo se beneficio concreto e regressioni verificate, con consenso esplicito. Aggiornare anche la fonte unica di progetto al prossimo consolidamento.

## 19 dicembre 2026 — recupero dopo interruzione della telemetria (sviluppo-test)

- Nella prova 1.0.4, dopo Stop SOC confermato, il cavo è passato da sconosciuto a collegato in circa 343 ms. La causa non è determinabile dal diario. La pausa è rimasta effettiva nei campioni disponibili. Il riavvio HA successivo è un evento distinto.
- Il recupero in carica esisteva già. Il test isolato ha evidenziato che anche Charge Enabled OFF era compatibile con uno snapshot coerente. Ora per riabilitare la gestione in carica servono anche Charge Enabled ON, modalità automatica, nessuna pausa esplicita e nessun comando pendente. Nessun nuovo comando.
- Dopo Stop SOC, se il veicolo identificato coincide, il limite è confermato, Pause, Charging OFF, Charge Enabled OFF, Start-Stop OFF e misura EV sotto 30 W concordano con dati validi, mostriamo soc_stop_pause_reobserved. È un riscontro elettrico. La continuità del cavo rimane incerta, il controllo resta sospeso e lo stop resta memorizzato. Nessuna tolleranza temporale introdotta. Invariata la verifica di distacco di 69 s.
- Otto test isolati Python 3.12 con HA simulato superati (python -m unittest discover -s tests -p test_soc_stop_telemetry_gap.py). Verificati anche veicolo diverso, segnali incoerenti, pausa esplicita e ripresa della gestione durante carica valida. Da verificare in HA e sul campo, incluso Start-Stop che il diario precedente non registra direttamente. Nessuna modifica firmware, planner o versione. Per tornare alla stabile mantenere la 1.0.4 pubblicata.

## 19 dicembre 2026 — verifica margine dopo pausa DPM e regressioni

- Dati sul campo della 1.0.4. Dopo la sospensione delle 19:12, ripresa rilevata alle 19:18:39. Alle 19:21:09 il controller conosceva auto, SOC, target e partenza ma mancava la potenza prudente. Ha chiesto 1,8 kW con budget illimitato. Alle 19:33:10 il margine era di nuovo disponibile (circa 76 min). Il target è stato raggiunto con largo anticipo.
- Causa. La stima usa una finestra di 20 minuti, almeno 6 campioni su almeno 6 minuti e nessun intervallo superiore a 3 minuti. Dopo una lacuna può mancare finché il vecchio campione resta nella finestra. Nel controller 1.0.4 il valore convenzionale 1.000.000 per margine assente aggira il trattamento prudente già presente nella policy. La previsione ETA è indipendente.
- Riproduzione isolata sul controller prima di qualsiasi modifica al budget. SOC 75%, obiettivo 80%, partenza fra 30 min, 7 campioni domestici di 0,15 kW da −13 a −7 min, poi 2,3 kW a intervalli di un minuto. Con margine assente, dopo due minuti è stata richiesta una riduzione da 4 a 1,8 kW anche per auto identificata. Nessun comando su dispositivi reali.
- Verifiche iniziali del branch. 299 test superati su ciascuno degli interpreti Python 3.12 e 3.13, compilazione e validazione JSON riuscite. Home Assistant Core 2026.11.1 su Python 3.14 con entità simulate ha superato tests/ha_field_trial.py (avvio, stop SOC, aumento target, ripresa, scollegamento, ripristino standby, avvio differito, annullamento e ricaricamento integrazione). Il sistema ospite impedisce il rilevamento delle interfacce di rete. Solo per questa prova è stato fornito 127.0.0.1 ad async_get_source_ip tramite mock locale esterno al repository.
- Hassfest locale dai sorgenti ufficiali di Core 2026.11.1 superato (1 integrazione, 0 non valide). Usato il metodo multiprocessing spawn per compatibilità con l'ambiente. Il workflow GitHub e la validazione Marketplace HACS sono separati da queste prove locali.
- Proposta aperta. Per auto identificata con partenza nota e margine temporaneamente assente, sospendere le nuove riduzioni discrezionali finché torna la stima. Distinguere le auto ospiti ed esaminare separatamente un limite già attivo. Nessuna modifica al budget in questo passaggio.

## 19 dicembre 2026 — correzione margine assente su sviluppo-test

- Risolta la proposta precedente. Per auto identificata, anche se il cloud perde temporaneamente l'identità, o con partenza impostata, margine sconosciuto o entro 45 minuti implica budget discrezionale zero. Solo ospiti senza orario e senza precedente identificazione conservano il budget illimitato. Nuova verifica prima dell'invio dopo il salvataggio dell'intento.
- Riutilizzata la gestione prudente esistente in LIMITED. Se il limite gestito frena la carica si può tornare alla potenza desiderata della sessione. Se il DPM assorbe già tutto il margine di potenza, si evita una scrittura inutile. Invariati stima, ETA, soglie, comandi Start-Stop e firmware.
- Otto nuove prove sul controller, inclusi il caso sintetico con partenza a 30 minuti (nessuna riduzione), recupero di margine sufficiente, perdita di identità, ospite, limite già attivo e annullamento prima dell'invio. 307 test superati sia su Python 3.12 sia su 3.13, compilazione e JSON verificati. Superata la prova isolata Core 2026.11.1 con la stessa simulazione locale dell'indirizzo di rete. Da confermare sul campo. Nessun rilascio. Per annullare solo questa modifica ripristinare il commit precedente 8d579af sul ramo di test.

## 19 dicembre 2026 — confronto delle potenze durante la ricarica

Tre letture puntuali con carichi domestici bassi. Tutte le potenze in W salvo impostazione. Il netto è la differenza tra contatore e somma dei due rami domestici. Gli scarti sono calcolati rispetto al netto.

| Impostazione | Contatore | Due Shelly | Netto stimato | Wallbox | Sonoff | Scarto wallbox | Scarto Sonoff |
|---|---:|---:|---:|---:|---:|---:|---:|
| 4 kW | 3944 | 93,1 | 3850,9 | 3863 | 3720 | +12,1 | −130,9 |
| 3 kW | 3000 | 93,4 | 2906,6 | 2910 | 2826 | +3,4 | −80,6 |
| 2 kW | 2065 | 101,4 | 1963,6 | 1950 | 1928 | −13,6 | −35,6 |

A 4 kW il dato AD era 3863 W e il dettaglio Sonoff indicava 225 V, 16,85 A e 3720 W. La schermata riepilogativa riportava 3860 e 3715 W. L'app Kia mostrava 3,7 kW. Letture non sincronizzate e risoluzioni diverse. Il confronto non separa perdite di linea, tolleranze e variazioni di carico.

La potenza wallbox sommata ai due Shelly approssima il contatore entro 14 W nei tre campioni. Da verificare con tensioni e carichi diversi. Nessuna garanzia di un tetto istantaneo, di precisione sui kWh cumulativi o di equivalenza tra potenza AC e potenza in batteria. Restano invariati firmware, DPM, storico e sensori usati dal controller.

## 19 dicembre 2026 — Rilascio stabile v1.0.5

- Pubblicazione autorizzata su main. Aggiornati manifest, README, changelog e note di rilascio. Il controller e i test sono quelli del ramo sviluppo-test a 4921532.
- Ripristino automatico dopo perdita di telemetria subordinato alle conferme elettriche e alla modalità. La pausa verificata dopo Stop SOC conserva il blocco se manca la prova di continuità del cavo.
- Per auto identificata o partenza impostata, nessuna nuova riduzione discrezionale con margine sconosciuto o ≤ 45 minuti. Verifica ripetuta prima del comando. Ospiti senza orario invariati.
- Le prove di sviluppo sono documentate sopra. Il workflow su main ripete i test Python 3.12/3.13, Core 2026.11.1, Hassfest e HACS prima della pubblicazione. Da verificare sul campo il recupero della telemetria e il comportamento dopo sospensione DPM.
- Firmware, misure energetiche e configurazione invariati. In caso di regressione ripristinare v1.0.4 e riavviare Home Assistant.
- La prima esecuzione su f5222a6 ha bloccato la pubblicazione per due asserzioni ferme a 1.0.4. Aggiornata la versione esatta attesa in test_lovelace_resource e test_structure. Nessuna modifica al codice di esecuzione. Ripetizione completa dei controlli prima del tag.

## 1 gennaio 2027 — v1.0.6

- Aggiornamento diretto su main autorizzato per questa versione. Nessuna modifica alle decisioni di ricarica, alle soglie, allo Stop SOC, al firmware o al formato dello storico.
- La scheda ascolta easywallbox_smart_history_changed per la propria configurazione e aggiorna la pagina dopo aggiunta o rimozione di righe. Riaggancio alla riconnessione, richieste simultanee accorpate, risorsa Lovelace aggiornata. Nessun dato di sessione nel messaggio. Resta necessario il doppio azzeramento firmware dopo il distacco.
- Il posticipo indica la compatibilità stimata con la partenza, il margine sotto 30 minuti, un possibile ritardo o dati insufficienti. Usa la stessa riserva prudenziale senza proporre orari passati.
- Con SOC raggiunto e segnali discordanti si attende conferma. Riprodotto il caso con potenza nulla e Charging ancora attivo. Conservato l’avviso su un eventuale limite residuo.
- Verifiche locali su Python 3.12 e test Node della scheda con WebSocket simulato. Il workflow ripete le prove Python e controlla la notifica nel runtime HA isolato prima del rilascio. Da verificare nella plancia reale dopo il primo aggiornamento della pagina. Per tornare indietro reinstallare v1.0.5, riavviare HA e ricaricare la plancia.
- Gli utenti senza permessi amministrativi aggiornano la scheda tramite il sensore Sessioni archiviate. Verificati entrambi i percorsi con Node.
