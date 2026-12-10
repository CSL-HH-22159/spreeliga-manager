/* Spreeliga-Manager – Rechenmaschine
 *
 * Simuliert die Bundesliga Spieltag für Spieltag, Spieler für Spieler, und rechnet kicker-Punkte.
 * Zwischen den Spieltagen passieren Dinge: Verletzungen, Abgänge nach Schluss des Transferfensters
 * (→ Sonderfenster mit einem Wechsel), Formkrisen und Formhochs, Trainerwechsel.
 *
 * Läuft im Browser (<script src="sim/engine.js"> → window.SpreeSim) und in Node (require).
 *
 * Grundsatz: Der Zufall hängt nur am Startwert, am Spieltag und an der Partie. Was ein Manager
 * aufstellt oder kauft, verschiebt ihn nicht. Gleicher Startwert = gleiche Bundesliga-Saison.
 *
 * Ablauf:  z = neueSaison(welt, startwert)
 *          vorbereiten(welt, z)            → Nachrichten vor dem nächsten Spieltag, ggf. Sonderfenster
 *          [Manager stellen auf / wechseln]
 *          spieltag(welt, z)               → Spieltag simuliert, Tabellen fortgeschrieben
 */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ Grundwerte
  const GRUND = {
    // aus der echten Saison 2026/27 (Ligapaket)
    eigentorAnteil: 0.018,       // 342 Tore im Spiel, 336 von Spielern
    vorlageAnteil: 0.88,         // 297 Vorlagen auf 336 Tore
    jokerGewicht: 0.3,           // Einwechselspieler: rund ein Drittel Spielzeit
    jokerAnzahl: [[5, 0.7], [4, 0.2], [3, 0.1]], // im Schnitt 4,7 je Team und Spiel
    jokerMitNote: 0.31,          // 287 von 924 Einwechslungen mit Note
    rotJeStart: 7 / 2178,
    gelbRotJeStart: 7 / 2178,
    noteJeTordiff: 0.33,         // Note je Tor Tordifferenz (gekappt bei ±3)
    noteJeTor: 1.15,             // eigenes Tor: gut eine Notenstufe besser (2020–2025: 2,42 mit Tor gegen 3,61 ohne)
    noteJeVorlage: 0.35,
    mvpTor: 4,                   // Gewicht eines Tores bei gleicher Bestnote
    mvpTorwart: 0.5,
    twNoteJeGegentor: 0.22,
    bankWert: 0.12,              // Transfermarkt: Bankspieler zählen mit 12 % (Ersatz bei Ausfällen)      // Torhüter: je Gegentor gut ein Fünftel Note schlechter (2020–2025: 0 GT → 2,70, 4 GT → 3,79)
    noteStreuung: 0.75,
    schrumpfEinsatz: 2,
    auswahlSchaerfe: 0.65,       // Exponent auf die Chancen beim Ziehen der 11 – geeicht an 70.232 echten Übergängen 2020–2025
    kaderStreuung: 0.5,          // Zufall bei der Nominierung des 20er-Spieltagskaders (Gumbel auf Logit)
    kurzfristigeAenderung: 0.02, // voraussichtliche Startelf: so viele Plätze ändern sich noch beim Anpfiff
    gelbJeStart: 0.15,           // gut 3 Gelbe je Bundesligaspiel
    gelbJeJoker: 0.05,
    gelbSperreAb: 5,             // 5., 10., 15. Gelbe = 1 Spiel Sperre
    sperreGelbRot: 1,
    sperreRot: 2, // voraussichtliche Startelf: so viele ändern sich noch beim Anpfiff
    schrumpfNote: 3,             // mit drei Saisons Historie je Spieler genügt wenig Ziehen zum Durchschnitt
    schrumpfTore: 1.5,
    schrumpfNoteTW: 14,          // Torhüter-Noten streuen zwischen Spielern weniger (geeicht an den echten Saisonpunkten)
    schrumpfTeam: 5,
    gemeinsameTore: 0.4,         // bivariates Poisson → Unentschieden 25 % wie 2020–2025
    gewichtVorsaison: 0.5,       // Tore der Vorsaison zählen halb in die Teamstärke
    abgaengeJeFenster: { 2: 3.0, 3: 1.5 }, // 2026/27: 5 Spieler nach ST1 weg (Erwartung je Spieltag davor)
    // Ausfälle: aus der kicker-Historie 2020–2025 (regeln\aufstellungsmodell.json), siehe bereite()
    verletzungJeStart: 0.055,    // geeicht: Stammspieler fehlen nach 6,9 % ihrer Startelfeinsätze (echt 2020–2025)
    verletzungJeJoker: 0.02,
    verletzungDauer: [[1, 0.61], [2, 0.16], [3, 0.07], [4, 0.08], [6, 0.03], [9, 0.03], [15, 0.01]],
    formWechselJeSpieltag: 0.03, // Stammspieler: Formhoch oder Formkrise
    formWirkung: 0.4,            // Notenstufen
    formDauer: [3, 5],
    trainerNachSieglos: 5,
    trainerWahrscheinlichkeit: 0.3,
    trainerEffekt: 0.08,         // Angriff +8 %, Gegentore −8 %
    trainerDauer: 6,
  };

  // ------------------------------------------------------------------ Zufall mit Startwert
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 ^ h1) >>> 0;
  }
  function zufall(...teile) {
    let a = hash(teile.join('|'));
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function poisson(r, lambda) {
    const L = Math.exp(-lambda); let k = 0, p = 1;
    do { k++; p *= r(); } while (p > L);
    return k - 1;
  }
  function normal(r) {
    const u = Math.max(r(), 1e-12), v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function waehleGewichtet(r, liste, gewicht) {
    let summe = 0; for (const x of liste) summe += gewicht(x);
    if (summe <= 0) return liste.length ? liste[Math.floor(r() * liste.length)] : null;
    let z = r() * summe;
    for (const x of liste) { z -= gewicht(x); if (z <= 0) return x; }
    return liste[liste.length - 1];
  }
  function ziehe(r, liste, anzahl, gewicht) {
    return liste.map(x => ({ x, k: Math.pow(r(), 1 / Math.max(gewicht(x), 1e-6)) }))
      .sort((a, b) => b.k - a.k).slice(0, anzahl).map(o => o.x);
  }
  function ausTabelle(r, tab) { let z = r(); for (const [w, p] of tab) { z -= p; if (z <= 0) return w; } return tab[tab.length - 1][0]; }

  // ------------------------------------------------------------------ Punkteformel
  function punkteNote(note) { return note == null ? 0 : Math.round((3.5 - note) * 4); }
  function punkte(formel, pos, z) {
    let p = punkteNote(z.note);
    p += (z.tore || 0) * (formel.torJePosition[pos] || 0);
    p += (z.assists || 0) * formel.assist;
    if (z.status === 'STARTER') p += formel.startelf;
    if (z.joker) p += formel.einwechslung;
    if (z.zuNull) p += formel.zuNullNurTorwart;
    if (z.mvp) p += formel.spielerDesSpiels;
    if (z.karte === 'rot') p += formel.rot;
    if (z.karte === 'gelbrot') p += formel.gelbRot;
    return p;
  }

  // ------------------------------------------------------------------ Welt aus dem Ligapaket
  function bereite(paket) {
    const F = paket.saison.felder, I = {}; F.forEach((f, i) => I[f] = i);
    const spieltage = paket.saison.spieltage;
    const nST = Object.keys(spieltage).length;
    const td = {}, gt = {};
    for (const m of paket.spielplan) if (m.tore) {
      td[m.spieltag + '|' + m.heim] = m.tore[0] - m.tore[1]; gt[m.spieltag + '|' + m.heim] = m.tore[1];
      td[m.spieltag + '|' + m.gast] = m.tore[1] - m.tore[0]; gt[m.spieltag + '|' + m.gast] = m.tore[0];
    }
    const H = (paket.spielerHistorie && paket.spielerHistorie.spieler) || {};
    const roh = {};
    for (const [pid, s] of Object.entries(paket.spieler)) {
      if (s.abgewandert || !s.verein) continue;
      const o = { pid, pos: s.position, mw: s.marktwert || 0, verein: s.verein, starts: 0, joker: 0, imKader: 0, nSum: 0, nN: 0, tore: 0, assists: 0, einheiten: 0 };
      for (const [st, zeilen] of Object.entries(spieltage)) {
        const z = zeilen[pid]; if (!z) continue;
        const status = z[I.Status];
        const jok = z[I.PktJoker] === 2 || (z[I.PktJoker] == null && status === 'BENCH' &&
          (z[I.Punkte] || 0) - [5, 6, 7, 8, 9, 10, 11].reduce((a, i) => a + (z[i] || 0), 0) === 2);
        if (status === 'STARTER' || status === 'BENCH') o.imKader++;   // INACTIVE = verletzt/gesperrt/nicht nominiert: zählt nicht gegen die Startchance
        if (status === 'STARTER') o.starts++; else if (jok) o.joker++;
        if (z[I.Note] != null) {
          const d = td[st + '|' + s.verein], g = gt[st + '|' + s.verein];
          o.nSum += s.position === 'GOALKEEPER'
            ? z[I.Note] - (g == null ? 0 : GRUND.twNoteJeGegentor * g)     // Torhüter: Note hängt an den Gegentoren
            : z[I.Note] + (d == null ? 0 : GRUND.noteJeTordiff * Math.max(-3, Math.min(3, d)))
              + GRUND.noteJeTor * (z[I.Tore] || 0) + GRUND.noteJeVorlage * (z[I.Assists] || 0);
          o.nN++;
        }
        o.tore += z[I.Tore] || 0; o.assists += z[I.Assists] || 0;
        if (status === 'STARTER' || jok) o.einheiten += status === 'STARTER' ? 1 : GRUND.jokerGewicht;
      }
      // Spielerhistorie der letzten drei Saisons dazu (gewichtet, siehe baue_ligapaket.py)
      const h = H[pid];
      if (h) { o.imKader += h[0]; o.starts += h[1]; o.joker += h[2]; o.nSum += h[3]; o.nN += h[4]; o.tore += h[5]; o.assists += h[6]; o.einheiten += h[7]; }
      roh[pid] = o;
    }
    const gruppen = {};
    for (const pos of ['GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'FORWARD']) {
      const l = Object.values(roh).filter(o => o.pos === pos).sort((a, b) => a.mw - b.mw);
      l.forEach((o, i) => o.gruppe = pos + '|' + Math.min(3, Math.floor(4 * i / l.length)));
    }
    for (const o of Object.values(roh)) {
      const g = gruppen[o.gruppe] || (gruppen[o.gruppe] = { n: 0, starts: 0, joker: 0, nichtStart: 0, noten: 0, nNoten: 0, tore: 0, assists: 0, einheiten: 0 });
      g.n += o.imKader; g.starts += o.starts; g.joker += o.joker; g.nichtStart += o.imKader - o.starts;
      g.noten += o.nSum; g.nNoten += o.nN;
      g.tore += o.tore; g.assists += o.assists; g.einheiten += o.einheiten;
    }
    // Rückfall: Gruppen ohne Noten oder Einsätze nehmen die Werte der ganzen Position
    const posG = {};
    for (const [key, g] of Object.entries(gruppen)) {
      const p = posG[key.split('|')[0]] || (posG[key.split('|')[0]] = { noten: 0, nNoten: 0, tore: 0, assists: 0, einheiten: 0 });
      p.noten += g.noten; p.nNoten += g.nNoten; p.tore += g.tore; p.assists += g.assists; p.einheiten += g.einheiten;
    }
    for (const [key, g] of Object.entries(gruppen)) {
      const p = posG[key.split('|')[0]];
      if (!g.nNoten) { g.noten = p.noten / p.nNoten; g.nNoten = 1; }
      if (!g.einheiten) { g.tore = p.tore / p.einheiten; g.assists = p.assists / p.einheiten; g.einheiten = 1; }
    }
    const schrumpf = (wert, n, prior, k) => (wert + k * prior) / (n + k);
    const spieler = {};
    for (const o of Object.values(roh)) {
      const g = gruppen[o.gruppe];
      const einheiten = o.einheiten;
      spieler[o.pid] = {
        pid: o.pid, pos: o.pos, verein: o.verein, mw: o.mw,
        pStart: schrumpf(o.starts, o.imKader, g.starts / Math.max(g.n, 1), GRUND.schrumpfEinsatz),
        pJoker: schrumpf(o.joker, o.imKader - o.starts, g.joker / Math.max(g.nichtStart, 1), GRUND.schrumpfEinsatz),
        basis: schrumpf(o.nSum, o.nN, g.noten / g.nNoten, o.pos === 'GOALKEEPER' ? GRUND.schrumpfNoteTW : GRUND.schrumpfNote),
        torRate: schrumpf(o.tore, einheiten, g.tore / g.einheiten, GRUND.schrumpfTore),
        vorlRate: schrumpf(o.assists, einheiten, g.assists / g.einheiten, GRUND.schrumpfTore),
      };
    }
    const spiele = paket.spielplan.filter(m => m.tore);
    // Ligamittel: laufende Saison und kicker-Historie, gewichtet nach Spielen (die Historie trägt den Heimvorteil)
    const L = paket.liga;
    const nL = L ? L.spiele : 0;
    const muH = (spiele.reduce((a, m) => a + m.tore[0], 0) + (L ? L.toreHeim * nL : 0)) / (spiele.length + nL);
    const muA = (spiele.reduce((a, m) => a + m.tore[1], 0) + (L ? L.toreAuswaerts * nL : 0)) / (spiele.length + nL);
    const mu = (muH + muA) / 2;
    const teams = {};
    const vor = paket.teamVorsaison || {};
    for (const id of Object.keys(paket.vereine)) {
      const v = vor[id], w = GRUND.gewichtVorsaison;     // Vorsaison zählt mit – Aufsteiger haben keine
      teams[id] = { id, tf: v ? w * v.tf : 0, tg: v ? w * v.tg : 0, sp: v ? w * v.sp : 0, aufsteiger: !v };
    }
    for (const m of spiele) {
      teams[m.heim].tf += m.tore[0]; teams[m.heim].tg += m.tore[1]; teams[m.heim].sp++;
      teams[m.gast].tf += m.tore[1]; teams[m.gast].tg += m.tore[0]; teams[m.gast].sp++;
    }
    const k = GRUND.schrumpfTeam;
    for (const t of Object.values(teams)) {
      t.angriff = (t.tf + k * mu) / (t.sp + k) / mu;
      t.abwehr = (t.tg + k * mu) / (t.sp + k) / mu;
      t.kader = Object.values(spieler).filter(s => s.verein === t.id);
    }
    // normieren: im Mittel 1, damit die Ligamittel (Heim-/Auswärtstore) erhalten bleiben
    const tl = Object.values(teams), mA = tl.reduce((a, t) => a + t.angriff, 0) / tl.length, mB = tl.reduce((a, t) => a + t.abwehr, 0) / tl.length;
    for (const t of tl) { t.angriff /= mA; t.abwehr /= mB; }
    const formel = paket.punkteformel;
    for (const t of Object.values(teams)) { t.erwTore = mu * t.angriff; t.erwGegen = mu * t.abwehr; }
    for (const s of Object.values(spieler)) {
      const tp = formel.torJePosition[s.pos] || 0, t = teams[s.verein];
      const egd = Math.max(-1.5, Math.min(1.5, t.erwTore - t.erwGegen));        // starke Teams gewinnen öfter → bessere Noten
      const note = s.pos === 'GOALKEEPER' ? s.basis + GRUND.twNoteJeGegentor * t.erwGegen : s.basis - GRUND.noteJeTordiff * egd;
      const zuNull = s.pos === 'GOALKEEPER' ? Math.exp(-t.erwGegen) * formel.zuNullNurTorwart : 0;
      s.imSpiel = 4 + (3.5 - note) * 4 + s.torRate * (tp + GRUND.noteJeTor * 4) + s.vorlRate * (2 + GRUND.noteJeVorlage * 4) + zuNull;
      s.alsJoker = 2 + GRUND.jokerGewicht * (s.torRate * tp + s.vorlRate * 2);
      s.erwartung = s.pStart * s.imSpiel + (1 - s.pStart) * s.pJoker * s.alsJoker;
    }
    const plan = {};
    for (const m of paket.spielplan) (plan[m.spieltag] = plan[m.spieltag] || []).push({ heim: m.heim, gast: m.gast });

    // Aufstellungsmodell (gelernt aus 2020–2025) und Startzustand jedes Spielers nach dem letzten echten Spieltag
    const modell = paket.modelle && paket.modelle.aufstellung;
    const startZustand = {};
    const nrn = Object.keys(spieltage).map(Number).sort((a, b) => a - b);
    for (const pid of Object.keys(spieler)) {
      const zst = { letzter: null, serieS: 0, serieB: 0, note: null, vorAusfall: null, ausfallL: 0 }, a = [0, 0];
      for (const n of nrn) {
        const zl = spieltage[n][pid];
        const st = zl ? ({ STARTER: 'S', BENCH: 'B', INACTIVE: 'I' }[zl[I.Status]] || 'I') : 'I';
        if (st === 'I' && zst.letzter !== 'I') zst.vorAusfall = zst.letzter;
        zst.serieS = st === 'S' ? zst.serieS + 1 : 0; zst.serieB = st === 'B' ? zst.serieB + 1 : 0;
        zst.ausfallL = st === 'I' ? zst.ausfallL + 1 : 0;
        zst.letzter = st; zst.note = zl ? zl[I.Note] : null;
        if (st !== 'I') { a[1]++; if (st === 'S') a[0]++; }
      }
      zst.vorAnteil = a[1] >= 3 ? a[0] / a[1] : (modell ? modell.neuAnteil : 0.3);
      startZustand[pid] = zst;
      // Schnitt der Datenbasis (kicker-Punkte je Einsatz = Startelf oder eingewechselt)
      let pk = 0, ei = 0;
      for (const n of nrn) {
        const zl = spieltage[n][pid]; if (!zl) continue;
        const st = zl[I.Status], jok = zl[I.PktJoker] === 2 || (zl[I.PktJoker] == null && st === 'BENCH' && (zl[I.Punkte] || 0) - [5, 6, 7, 8, 9, 10, 11].reduce((x, i) => x + (zl[i] || 0), 0) === 2);
        if (st === 'STARTER' || jok) { ei++; pk += zl[I.Punkte] || 0; }
      }
      spieler[pid].vorsaison = { punkte: pk, einsaetze: ei };
    }
    const fenster = (paket.regeln.transferfenster || []).find(f => f.wechsel === 1);
    return {
      paket, GRUND, formel, spieler, teams, plan, muH, muA,
      formationen: paket.regeln.formationen || ['1442'],
      obergrenze: paket.regeln.kaderwertObergrenze || 42500000,
      quoten: (paket.regeln.kader || {}).quoten || { GOALKEEPER: 3, DEFENDER: 7, MIDFIELDER: 7, FORWARD: 5 },
      sonderfensterVor: (fenster && fenster.vorSpieltag) || 3,
      spieltage: Object.keys(plan).map(Number).sort((a, b) => a - b),
      modell, startZustand,
    };
  }

  // ------------------------------------------------------------------ Saison-Zustand
  function neueSaison(welt, startwert, opt = {}) {
    const z = {
      startwert: String(startwert), nr: 0, ende: welt.spieltage[welt.spieltage.length - 1],
      verletzt: {},       // pid → { bis: letzter Spieltag, der fehlt }
      weg: {},            // pid → Spieltag, ab dem er fehlt
      form: {},           // pid → { wert, bis }
      trainer: {},        // verein → { bis }
      gesperrt: {},       // pid → { bis, grund }
      gelb: {},           // pid → Gelbe Karten
      letzte: {},         // pid → { start, note } aus dem letzten Spiel
      zust: JSON.parse(JSON.stringify(welt.startZustand || {})),  // Aufstellungs-Gedächtnis je Spieler
      zaehl: {},          // pid → [Startelf, im Kader] in dieser Saison
      stat: {},           // pid → [kicker-Punkte, Einsätze] in dieser Saison
      serie: {},          // verein → Siege in Folge
      sieglos: {},        // verein → Spiele ohne Sieg in Folge
      tabelle: {}, manager: {}, nachrichten: [], spieltage: [], sonderfenster: null,
    };
    for (const id of Object.keys(welt.teams)) { z.tabelle[id] = { id, sp: 0, s: 0, u: 0, n: 0, tf: 0, tg: 0, pkt: 0 }; z.sieglos[id] = 0; z.serie[id] = 0; }
    for (const [kurz, m] of Object.entries(welt.paket.manager)) {
      const kader = m.kader ? m.kader.startelf.concat(m.kader.bank) : [];
      z.manager[kurz] = { kurz, kader, gesamt: 0, verlauf: [], aufstellung: null, wechsel: 0, mensch: kurz === opt.mensch };
    }
    // Spieler, die schon im Ligapaket als abgewandert stehen, sind von Anfang an weg
    for (const [pid, s] of Object.entries(welt.paket.spieler)) if (s.abgewandert) z.weg[pid] = 1;
    return z;
  }

  const verfuegbar = (z, pid, nr) => !grund(z, pid, nr);
  function grund(z, pid, nr) {
    if (z.weg[pid] && z.weg[pid] <= nr) return 'weg';
    if (z.verletzt[pid] && z.verletzt[pid].bis >= nr) return 'verletzt';
    if (z.gesperrt && z.gesperrt[pid] && z.gesperrt[pid].bis >= nr) return 'gesperrt';
    return null;
  }

  // ------------------------------------------------------------------ Zwischen den Spieltagen
  function vorbereiten(welt, z) {
    const nr = z.nr + 1;
    const r = zufall(z.startwert, 'vor', nr);
    const eintrag = { nr, news: [] };
    z.nachrichten.push(eintrag);
    const news = eintrag.news;
    const imKader = pid => Object.values(z.manager).filter(m => m.kader.includes(pid)).map(m => m.kurz);
    const name = pid => (welt.paket.spieler[pid] || {}).name || pid;
    const verein = id => (welt.paket.vereine[id] || {}).kurz || id;

    // geheilt
    for (const [pid, v] of Object.entries(z.verletzt)) if (v.bis < nr) {
      delete z.verletzt[pid];
      if (imKader(pid).length) news.push({ art: 'fit', pid, text: `${name(pid)} ist wieder fit.` });
    }
    // Abgänge nach Schluss des Transferfensters
    const erwartet = welt.GRUND.abgaengeJeFenster[nr];
    if (erwartet) {
      const anzahl = poisson(r, erwartet);
      const kandidaten = Object.values(welt.spieler).filter(s => verfuegbar(z, s.pid, nr) && !z.weg[s.pid]);
      for (const s of ziehe(r, kandidaten, anzahl, s => Math.sqrt(s.mw / 1e6) * (0.5 + s.pStart))) {
        z.weg[s.pid] = nr;
        const ziele = ['in die Premier League', 'nach Spanien', 'nach Italien', 'nach Frankreich', 'in die Türkei', 'nach Saudi-Arabien', 'in die MLS'];
        const ziel = ziele[Math.floor(r() * ziele.length)];
        news.push({ art: 'abgang', pid: s.pid, wichtig: imKader(s.pid).length > 0, ziel,
          text: `Last-Minute-Wechsel: ${name(s.pid)} (${verein(s.verein)}) geht ${ziel}.` });
      }
    }
    // Form
    for (const [pid, f] of Object.entries(z.form)) if (f.bis < nr) delete z.form[pid];
    if (nr > 1) for (const s of Object.values(welt.spieler)) {
      if (s.pStart < 0.5 || z.form[s.pid] || !verfuegbar(z, s.pid, nr)) continue;
      if (r() < welt.GRUND.formWechselJeSpieltag) {
        const hoch = r() < 0.5, dauer = welt.GRUND.formDauer[0] + Math.floor(r() * (welt.GRUND.formDauer[1] - welt.GRUND.formDauer[0] + 1));
        z.form[s.pid] = { wert: hoch ? -welt.GRUND.formWirkung : welt.GRUND.formWirkung, bis: nr + dauer - 1 };
        if (imKader(s.pid).length) news.push({ art: hoch ? 'formhoch' : 'formkrise', pid: s.pid,
          text: hoch ? `${name(s.pid)} ist in Topform.` : `${name(s.pid)} steckt in einer Formkrise.` });
      }
    }
    // Trainerwechsel
    for (const [id, t] of Object.entries(z.trainer)) if (t.bis < nr) delete z.trainer[id];
    for (const [pid, g] of Object.entries(z.gesperrt)) if (g.bis < nr) delete z.gesperrt[pid];
    if (nr > 6) {
      const tab = Object.values(z.tabelle).sort((a, b) => b.pkt - a.pkt || (b.tf - b.tg) - (a.tf - a.tg));
      for (const t of tab.slice(-4)) {
        if (z.sieglos[t.id] >= welt.GRUND.trainerNachSieglos && !z.trainer[t.id] && r() < welt.GRUND.trainerWahrscheinlichkeit) {
          z.trainer[t.id] = { bis: nr + welt.GRUND.trainerDauer - 1 };
          news.push({ art: 'trainer', text: `${verein(t.id)} trennt sich nach ${z.sieglos[t.id]} Spielen ohne Sieg vom Trainer.` });
        }
      }
    }
    // Sonderfenster
    z.sonderfenster = null;
    if (nr === welt.sonderfensterVor) {
      z.sonderfenster = { nr, wechsel: 1 };
      news.push({ art: 'fenster', text: `Sonderfenster vor dem ${nr}. Spieltag: Jeder Manager darf einen Wechsel machen.` });
      for (const m of Object.values(z.manager)) m.wechsel = 1;
    }
    // Voraussichtliche Aufstellungen der Bundesligisten (wie die kicker-Vorschau)
    z.bl = { nr, teams: {}, status: {} };
    for (const id of Object.keys(welt.teams).sort()) {
      const a = startelfAuslosen(zufall(z.startwert, 'aufst', nr, id), welt, z, welt.teams[id], nr);
      z.bl.teams[id] = { start: a.start.map(x => x.pid), bank: a.bank.map(x => x.pid) };
      for (const x of a.start) z.bl.status[x.pid] = 'start';
      for (const x of a.bank) z.bl.status[x.pid] = 'bank';
    }
    // Rückblick: Schlagzeilen vom letzten Spieltag (deine Spieler zuerst)
    const vorher = z.spieltage[z.spieltage.length - 1];
    if (vorher && vorher.schlagzeilen) {
      const mensch = Object.values(z.manager).find(m => m.mensch);
      const meine = vorher.schlagzeilen.filter(h => h.pid && mensch && mensch.kader.includes(h.pid));
      const rest = vorher.schlagzeilen.filter(h => !meine.includes(h)).slice(0, Math.max(3, 6 - meine.length));
      for (const h of meine.concat(rest)) news.push({ art: 'bericht', pid: h.pid, text: h.text });
    }
    // Gesperrt
    for (const [pid, g] of Object.entries(z.gesperrt)) if (g.bis === nr && imKader(pid).length)
      news.push({ art: 'gesperrt', pid, text: `${name(pid)} fehlt gesperrt (${g.grund === 'gelb' ? 'Gelbsperre' : g.grund === 'rot' ? 'Rote Karte' : 'Gelb-Rot'}).` });
    // Aufstellungsmeldungen: Stammspieler überraschend draußen, Rückkehrer
    for (const pid of Object.keys(z.bl.status)) {
      const s = welt.spieler[pid], l = z.letzte[pid];
      if (!s || !l || !imKader(pid).length) continue;
      if (l.start && z.bl.status[pid] === 'bank' && s.pStart > 0.6)
        news.push({ art: 'bank', pid, text: l.note != null && l.note >= 4.5 ? `${name(pid)} muss nach schwacher Leistung (Note ${String(l.note).replace('.', ',')}) wohl auf die Bank.` : `${name(pid)} steht laut Vorschau überraschend nicht in der Startelf.` });
      if (!l.start && z.bl.status[pid] === 'start' && s.pStart < 0.35)
        news.push({ art: 'startelf', pid, text: `${name(pid)} rückt laut Vorschau in die Startelf.` });
    }
    // laufende Verletzungen im Kader nennen
    for (const [pid, v] of Object.entries(z.verletzt)) if (v.seit === nr - 1 && imKader(pid).length)
      news.push({ art: 'verletzt', pid, text: `${name(pid)} fällt verletzt aus – ${v.bis - nr + 1 === 1 ? 'ein Spieltag' : (v.bis - nr + 1) + ' Spieltage'}.` });

    // Computer-Manager reagieren
    for (const m of Object.values(z.manager)) {
      if (m.mensch) continue;
      if (m.wechsel) autoWechsel(welt, z, m, nr);
      m.aufstellung = autoAufstellung(welt, z, m.kader, nr);
    }
    const menschen = Object.values(z.manager).filter(m => m.mensch);
    for (const m of menschen) if (!m.aufstellung || m.aufstellung.startelf.some(pid => !verfuegbar(z, pid, nr)))
      m.aufstellung = m.aufstellung ? m.aufstellung : autoAufstellung(welt, z, m.kader, nr);
    z.vorbereitet = nr;
    return news;
  }

  // ------------------------------------------------------------------ Kader und Aufstellung
  // Punkteschnitt je Einsatz: laufende Saison, sonst Vorsaison (Datenbasis), sonst keiner
  function schnitt(welt, z, pid) {
    const a = z.stat && z.stat[pid];
    if (a && a[1] > 0) return { wert: a[0] / a[1], einsaetze: a[1], quelle: 'saison' };
    const v = welt.spieler[pid] && welt.spieler[pid].vorsaison;
    if (v && v.einsaetze > 0) return { wert: v.punkte / v.einsaetze, einsaetze: v.einsaetze, quelle: 'vorsaison' };
    return { wert: null, einsaetze: 0, quelle: null };
  }
  function voraussichtlich(z, pid, nr) {
    if (z.weg[pid] && z.weg[pid] <= nr) return 'weg';
    if (z.verletzt[pid] && z.verletzt[pid].bis >= nr) return 'verletzt';
    if (z.gesperrt && z.gesperrt[pid] && z.gesperrt[pid].bis >= nr) return 'gesperrt';
    if (z.bl && z.bl.nr === nr) return z.bl.status[pid] || 'aus';
    return null;
  }
  function erwartung(welt, z, pid, nr) {
    const s = welt.spieler[pid];
    if (!s || !verfuegbar(z, pid, nr)) return 0;
    const f = z.form[pid] ? -z.form[pid].wert * 4 : 0;   // Topform = bessere Note = mehr Punkte
    const v = voraussichtlich(z, pid, nr), k = welt.GRUND.kurzfristigeAenderung;
    if (v === 'start') return (1 - k) * (s.imSpiel + f) + k * s.pJoker * s.alsJoker;
    if (v === 'bank') return s.pJoker * s.alsJoker + k * 0.5 * (s.imSpiel + f);
    if (v === 'aus') return 0;
    return s.erwartung + s.pStart * f;
  }
  function autoAufstellung(welt, z, kader, nr) {
    const pos = pid => (welt.paket.spieler[pid] || {}).position;
    const nach = p => kader.filter(pid => pos(pid) === p).sort((a, b) => erwartung(welt, z, b, nr) - erwartung(welt, z, a, nr));
    const T = nach('GOALKEEPER'), D = nach('DEFENDER'), M = nach('MIDFIELDER'), S = nach('FORWARD');
    let beste = null;
    for (const f of welt.formationen) {
      const [, d, m, s] = f.split('').map(Number);
      if (D.length < d || M.length < m || S.length < s || !T.length) continue;
      const elf = [T[0], ...D.slice(0, d), ...M.slice(0, m), ...S.slice(0, s)];
      const wert = elf.reduce((a, pid) => a + erwartung(welt, z, pid, nr), 0);
      if (!beste || wert > beste.wert) beste = { formation: f, startelf: elf, wert };
    }
    return beste;
  }
  function kaderwert(welt, kader) { return kader.reduce((a, pid) => a + ((welt.paket.spieler[pid] || {}).marktwert || 0), 0); }
  // Ein Wechsel: abgeben → gleiche Position kaufen, Kaderwert bleibt unter der Obergrenze
  function wechsle(welt, z, m, raus, rein) {
    const sp = welt.paket.spieler;
    if (!m.wechsel) return 'Kein Wechsel mehr frei.';
    if (!m.kader.includes(raus)) return 'Spieler ist nicht im Kader.';
    if (m.kader.includes(rein)) return 'Spieler ist schon im Kader.';
    if (!sp[rein] || sp[rein].position !== sp[raus].position) return 'Nur Wechsel auf gleicher Position.';
    if (z.weg[rein]) return 'Spieler ist nicht mehr in der Bundesliga.';
    const neu = m.kader.map(p => p === raus ? rein : p);
    if (kaderwert(welt, neu) > welt.obergrenze) return 'Kaderwert über der Obergrenze.';
    m.kader = neu; m.wechsel--;
    if (m.aufstellung) m.aufstellung.startelf = m.aufstellung.startelf.map(p => p === raus ? rein : p);
    z.nachrichten[z.nachrichten.length - 1].news.push({ art: 'wechsel', text: `${(welt.paket.manager[m.kurz] || {}).name}: ${sp[raus].name} raus, ${sp[rein].name} rein.` });
    return null;
  }
  function wechselKandidaten(welt, z, m, raus, nr) {
    const sp = welt.paket.spieler, pos = sp[raus].position;
    const frei = welt.obergrenze - kaderwert(welt, m.kader) + (sp[raus].marktwert || 0);
    return Object.values(welt.spieler)
      .filter(s => s.pos === pos && !m.kader.includes(s.pid) && verfuegbar(z, s.pid, nr) && (sp[s.pid].marktwert || 0) <= frei)
      .sort((a, b) => erwartung(welt, z, b.pid, nr) - erwartung(welt, z, a.pid, nr));
  }
  function autoWechsel(welt, z, m, nr) {
    // Den Spieler ersetzen, dessen Ausfall am meisten kostet (weg schlägt verletzt)
    const sp = welt.paket.spieler;
    const opfer = m.kader.map(pid => ({ pid, g: grund(z, pid, nr), e: (welt.spieler[pid] || {}).erwartung || 0 }))
      .filter(x => x.g).sort((a, b) => (b.g === 'weg') - (a.g === 'weg') || b.e - a.e);
    const raus = opfer.length ? opfer[0].pid : m.kader.slice().sort((a, b) => erwartung(welt, z, a, nr) - erwartung(welt, z, b, nr))[0];
    const k = wechselKandidaten(welt, z, m, raus, nr)[0];
    if (k && erwartung(welt, z, k.pid, nr) > erwartung(welt, z, raus, nr)) wechsle(welt, z, m, raus, k.pid);
    m.wechsel = 0;
  }

  // ------------------------------------------------------------------ Transfermarkt vor der Saison (Kicker-Modus)
  // Regeln: 22 Spieler in festen Quoten, Kaderwert bis zur Obergrenze, ein Spieler kann bei mehreren Managern sein.
  const POSITIONEN = ['GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'FORWARD'];
  function mw(welt, pid) { return (welt.paket.spieler[pid] || {}).marktwert || 0; }
  function kaderStatus(welt, kader) {
    const je = {};
    for (const p of POSITIONEN) je[p] = { ist: kader.filter(pid => (welt.paket.spieler[pid] || {}).position === p).length, soll: welt.quoten[p] };
    const wert = kaderwert(welt, kader), frei = welt.obergrenze - wert;
    const fehler = [];
    for (const p of POSITIONEN) if (je[p].ist !== je[p].soll) fehler.push(`${p}: ${je[p].ist} von ${je[p].soll}`);
    if (wert > welt.obergrenze) fehler.push('Kaderwert über der Obergrenze');
    return { je, wert, frei, fehler, ok: !fehler.length, offen: POSITIONEN.reduce((a, p) => a + Math.max(0, je[p].soll - je[p].ist), 0) };
  }
  // günstigste Restkosten, um die übrigen Plätze zu füllen (damit man sich nicht in eine Sackgasse kauft)
  function restKosten(welt, kader, ohne) {
    const st = kaderStatus(welt, kader); let summe = 0;
    for (const p of POSITIONEN) {
      const n = Math.max(0, st.je[p].soll - st.je[p].ist); if (!n) continue;
      const preise = Object.values(welt.spieler).filter(s => s.pos === p && !kader.includes(s.pid) && s.pid !== ohne).map(s => mw(welt, s.pid)).sort((a, b) => a - b);
      summe += preise.slice(0, n).reduce((a, b) => a + b, 0);
    }
    return summe;
  }
  function kaufPruefen(welt, kader, pid) {
    const sp = welt.paket.spieler[pid];
    if (!sp || !welt.spieler[pid]) return 'Spieler ist nicht (mehr) in der Bundesliga.';
    if (kader.includes(pid)) return 'Schon im Kader.';
    const st = kaderStatus(welt, kader);
    if (st.je[sp.position].ist >= st.je[sp.position].soll) return `Alle ${st.je[sp.position].soll} Plätze dieser Position sind belegt.`;
    if (st.wert + mw(welt, pid) > welt.obergrenze) return 'Dafür reicht das Geld nicht.';
    const neu = kader.concat([pid]);
    if (kaderwert(welt, neu) + restKosten(welt, neu) > welt.obergrenze) return 'Danach reicht das Geld nicht mehr für die übrigen Plätze.';
    return null;
  }
  // Wert eines Kaders = erwartete Punkte der besten Startelf + ein wenig für die Bank (Ersatz bei Ausfällen)
  function kaderWert(welt, kader, wert) {
    const nach = {};
    for (const p of POSITIONEN) nach[p] = [];
    for (const pid of kader) { const s = welt.spieler[pid]; if (s) nach[s.pos].push(wert(s)); }
    for (const p of POSITIONEN) nach[p].sort((a, b) => b - a);
    const sum = (l, n) => { let x = 0; for (let i = 0; i < Math.min(n, l.length); i++) x += l[i]; return x; };
    let best = -Infinity;
    for (const f of welt.formationen) {
      const [, d, m, st] = f.split('').map(Number);
      best = Math.max(best, sum(nach.GOALKEEPER, 1) + sum(nach.DEFENDER, d) + sum(nach.MIDFIELDER, m) + sum(nach.FORWARD, st));
    }
    const alle = POSITIONEN.reduce((a, p) => a + sum(nach[p], 99), 0);
    return best + welt.GRUND.bankWert * (alle - best);
  }
  function lagrangeKader(welt, wert, fest = []) {
    const je = {}, festPos = {};
    for (const p of POSITIONEN) {
      festPos[p] = fest.filter(pid => (welt.paket.spieler[pid] || {}).position === p);
      je[p] = Object.values(welt.spieler).filter(s => s.pos === p && !fest.includes(s.pid));
    }
    const mio = pid => mw(welt, pid) / 1e6, bw = welt.GRUND.bankWert;
    function auswahl(f, lam) {
      const [, d, m, st] = f.split('').map(Number), start = { GOALKEEPER: 1, DEFENDER: d, MIDFIELDER: m, FORWARD: st };
      const kader = fest.slice();
      for (const p of POSITIONEN) {
        const nStart = Math.max(0, start[p] - festPos[p].length);                 // feste Spieler belegen zuerst Startplätze
        const nBank = Math.max(0, welt.quoten[p] - Math.max(start[p], festPos[p].length));
        const s1 = je[p].slice().sort((a, b) => (wert(b) - lam * mio(b.pid)) - (wert(a) - lam * mio(a.pid))).slice(0, nStart);
        const rest = je[p].filter(s => !s1.includes(s)).sort((a, b) => (bw * wert(b) - lam * mio(b.pid)) - (bw * wert(a) - lam * mio(a.pid)))
          .slice(0, nBank);
        kader.push(...s1.map(s => s.pid), ...rest.map(s => s.pid));
      }
      return kader;
    }
    let best = null;
    for (const f of welt.formationen) {
      let lo = 0, hi = 20;
      for (let i = 0; i < 25; i++) {                       // kleinstes λ, bei dem der Kader ins Budget passt
        const mid = (lo + hi) / 2;
        if (kaderwert(welt, auswahl(f, mid)) <= welt.obergrenze) hi = mid; else lo = mid;
      }
      const k = auswahl(f, hi), v = kaderWert(welt, k, wert);
      if (!best || v > best.v) best = { k, v };
    }
    return best.k;
  }
  // füllt offene Plätze und verbessert den Kader schrittweise (Tausch auf gleicher Position), solange das Geld reicht.
  // behalte: Spieler, die nicht abgegeben werden (z. B. der vorhandene Kader beim reinen Auffüllen)
  function autoFuellen(welt, kader, opt = {}) {
    const wert = opt.wert || (s => s.erwartung);
    const behalte = new Set(opt.behalte || []);
    kader = kader.filter(pid => welt.spieler[pid] || behalte.has(pid));
    // 0. offene Plätze: Budget per Lagrange-Verfahren verteilen (je Formation und „Preis pro Punkt“ die beste Auswahl),
    //    vorhandene Spieler bleiben fest eingeplant
    if (kaderStatus(welt, kader).offen) {
      const k = lagrangeKader(welt, wert, kader);
      if (kaderStatus(welt, k).ok) kader = k;
    }
    // 1. offene Plätze mit den günstigsten Spielern schließen
    for (const p of POSITIONEN) {
      const st = kaderStatus(welt, kader);
      const n = st.je[p].soll - st.je[p].ist; if (n <= 0) continue;
      const billig = Object.values(welt.spieler).filter(s => s.pos === p && !kader.includes(s.pid))
        .sort((a, b) => mw(welt, a.pid) - mw(welt, b.pid) || wert(b) - wert(a)).slice(0, n);
      kader = kader.concat(billig.map(s => s.pid));
    }
    // 2. schrittweise verbessern: jeweils den Tausch mit dem größten Gewinn
    const kandidaten = {};
    for (const p of POSITIONEN) kandidaten[p] = Object.values(welt.spieler).filter(s => s.pos === p).sort((a, b) => wert(b) - wert(a)).slice(0, 80);
    let aktuell = kaderWert(welt, kader, wert);
    for (let runde = 0; runde < 120; runde++) {
      const frei = welt.obergrenze - kaderwert(welt, kader);
      let bester = null;
      for (const raus of kader) {
        if (behalte.has(raus)) continue;
        const sr = welt.spieler[raus], pos = sr ? sr.pos : (welt.paket.spieler[raus] || {}).position;
        for (const k of kandidaten[pos] || []) {
          if (kader.includes(k.pid)) continue;
          if (mw(welt, k.pid) - mw(welt, raus) > frei) continue;
          const neu = kader.map(x => x === raus ? k.pid : x);
          const g = kaderWert(welt, neu, wert) - aktuell;
          if (g > 1e-6 && (!bester || g > bester.g)) bester = { g, neu };
        }
      }
      if (!bester) break;
      kader = bester.neu; aktuell += bester.g;
    }
    return kader;
  }

  // ------------------------------------------------------------------ Ein Spieltag
  const chance = (p, h) => Math.pow(Math.max(p, 0.01) / Math.max(1.02 - p, 0.02), h);
  const sig = x => 1 / (1 + Math.exp(-x));
  const lg = p => { p = Math.min(Math.max(p, 0.02), 0.98); return Math.log(p / (1 - p)); };
  // Wahrscheinlichkeit, dass der Spieler beginnt (wenn er im Kader steht) – logistisches Modell aus 2020–2025
  function startChance(welt, z, s) {
    const M = welt.modell;
    if (!M) return s.pStart;
    const zs = (z.zust && z.zust[s.pid]) || { letzter: 'B', serieS: 0, serieB: 0, note: null, vorAusfall: null, vorAnteil: M.neuAnteil };
    const a = (z.zaehl && z.zaehl[s.pid]) || [0, 0];
    const rang = (a[0] + M.priorK * (zs.vorAnteil ?? s.pStart)) / (a[1] + M.priorK);
    const S = zs.letzter === 'S', I = zs.letzter === 'I', B = zs.letzter === 'B';
    const rl = lg(rang);
    const st = I && zs.vorAusfall === 'S', L = I && zs.ausfallL >= 1 ? Math.log(zs.ausfallL) : 0;
    const x = [1, +S, +I, +st, S ? Math.log1p(zs.serieS) : 0, B ? Math.log1p(zs.serieB) : 0,
      S && zs.note != null ? zs.note - 3.5 : 0, rl, rl * +S, L, L * +st, +(I && zs.vorAusfall == null)];
    let v = 0; for (let i = 0; i < Math.min(x.length, M.gewichte.length); i++) v += x[i] * M.gewichte[i];
    return sig(v);
  }
  function startelfAuslosen(r, welt, z, team, nr) {
    const kader = team.kader.filter(s => verfuegbar(z, s.pid, nr));
    const p = new Map(kader.map(s => [s, startChance(welt, z, s)]));
    const odds = s => { const q = Math.min(p.get(s), 0.995); return Math.pow(q / (1 - q), welt.GRUND.auswahlSchaerfe); };
    // Stufe 1: Spieltagskader (20 Mann: 2 Torhüter, 18 Feldspieler) – nach Chance mit etwas Zufall
    const gumbel = () => -Math.log(-Math.log(Math.max(r(), 1e-9)));
    const wert = new Map(kader.map(s => [s, lg(p.get(s)) + welt.GRUND.kaderStreuung * gumbel()]));
    const nachWert = l => l.slice().sort((a, b) => wert.get(b) - wert.get(a));
    const torh = nachWert(kader.filter(s => s.pos === 'GOALKEEPER')).slice(0, 2);
    const feldKader = nachWert(kader.filter(s => s.pos !== 'GOALKEEPER')).slice(0, 18);
    // Stufe 2: die Elf aus dem Spieltagskader
    const tw = ziehe(r, torh, 1, s => odds(s) * odds(s));
    let f = ziehe(r, feldKader, 10, odds);
    const MIN = { DEFENDER: 3, MIDFIELDER: 2, FORWARD: 1 };   // plausible Mannschaft
    for (const [pos, min] of Object.entries(MIN)) {
      while (f.filter(s => s.pos === pos).length < min) {
        const kand = feldKader.filter(s => s.pos === pos && !f.includes(s)).sort((a, b) => odds(b) - odds(a))[0];
        const zuviel = f.filter(s => s.pos !== pos && f.filter(t => t.pos === s.pos).length > (MIN[s.pos] || 0)).sort((a, b) => odds(a) - odds(b))[0];
        if (!kand || !zuviel) break;
        f = f.map(s => s === zuviel ? kand : s);
      }
    }
    const start = tw.concat(f);
    const bank = torh.concat(feldKader).filter(s => !start.includes(s));
    return { start, bank };
  }
  function stelleAuf(r, welt, z, team, nr) {
    const by = pid => welt.spieler[pid];
    let start, bank;
    const v = z.bl && z.bl.nr === nr && z.bl.teams[team.id];
    if (v) { start = v.start.map(by).filter(s => verfuegbar(z, s.pid, nr)); bank = v.bank.map(by).filter(s => verfuegbar(z, s.pid, nr)); }
    else { const a = startelfAuslosen(r, welt, z, team, nr); start = a.start; bank = a.bank; }
    // kurzfristige Änderungen beim Anpfiff
    start = start.map(s => {
      if (r() >= welt.GRUND.kurzfristigeAenderung) return s;
      const ersatz = bank.filter(b => (b.pos === 'GOALKEEPER') === (s.pos === 'GOALKEEPER'));
      if (!ersatz.length) return s;
      const e = waehleGewichtet(r, ersatz, b => b.pStart + 0.05);
      bank = bank.filter(b => b !== e).concat([s]); return e;
    });
    const joker = ziehe(r, bank.filter(s => s.pos !== 'GOALKEEPER'), ausTabelle(r, welt.GRUND.jokerAnzahl), s => s.pJoker + 0.02);
    return { start, joker, bank: bank.filter(s => !joker.includes(s)) };
  }

  function simuliereSpieltag(welt, z, nr) {
    const G = welt.GRUND, ergebnis = { nr, spiele: [], spieler: {}, verletzungen: [] };
    (welt.plan[nr] || []).forEach((p, idx) => {
      const r = zufall(z.startwert, nr, idx);
      const H = welt.teams[p.heim], A = welt.teams[p.gast];
      const aufst = [H, A].map(t => stelleAuf(r, welt, z, t, nr));
      const tr = id => z.trainer[id] ? G.trainerEffekt : 0;
      const lamH = welt.muH * H.angriff * (1 + tr(H.id)) * A.abwehr * (1 - tr(A.id));
      const lamA = welt.muA * A.angriff * (1 + tr(A.id)) * H.abwehr * (1 - tr(H.id));
      const gem = poisson(r, G.gemeinsameTore);
      const tore = [poisson(r, Math.max(lamH - G.gemeinsameTore, 0.05)) + gem, poisson(r, Math.max(lamA - G.gemeinsameTore, 0.05)) + gem];
      const zeilen = {};
      aufst.forEach((a, s) => {
        for (const sp of a.start) zeilen[sp.pid] = { status: 'STARTER', tore: 0, assists: 0, s, sp };
        for (const sp of a.joker) zeilen[sp.pid] = { status: 'BENCH', joker: true, tore: 0, assists: 0, s, sp };
        for (const sp of a.bank) zeilen[sp.pid] = { status: 'BENCH', tore: 0, assists: 0, s, sp };
      });
      const ereignisse = [];
      for (let s = 0; s < 2; s++) {
        const imSpiel = aufst[s].start.concat(aufst[s].joker);
        const gew = sp => (zeilen[sp.pid].status === 'STARTER' ? 1 : G.jokerGewicht);
        for (let g = 0; g < tore[s]; g++) {
          const min = 1 + Math.floor(r() * 93);
          if (r() < G.eigentorAnteil) { ereignisse.push({ min, art: 'tor', seite: s, eigentor: true }); continue; }
          const sch = waehleGewichtet(r, imSpiel, sp => sp.torRate * gew(sp));
          zeilen[sch.pid].tore++;
          let vor = null;
          if (r() < G.vorlageAnteil) {
            vor = waehleGewichtet(r, imSpiel.filter(x => x !== sch), sp => sp.vorlRate * gew(sp));
            if (vor) zeilen[vor.pid].assists++;
          }
          ereignisse.push({ min, art: 'tor', seite: s, pid: sch.pid, vorlage: vor && vor.pid });
        }
      }
      for (const [pid, zl] of Object.entries(zeilen)) {
        const diff = zl.s === 0 ? tore[0] - tore[1] : tore[1] - tore[0];
        if (zl.status === 'STARTER' || zl.joker) {
          const f = zl.status === 'STARTER' ? 1 : 0.35, k = r();
          if (k < G.rotJeStart * f) zl.karte = 'rot';
          else if (k < (G.rotJeStart + G.gelbRotJeStart) * f) zl.karte = 'gelbrot';
          else if (r() < (zl.status === 'STARTER' ? G.gelbJeStart : G.gelbJeJoker)) zl.gelb = true;
          if (zl.karte || zl.gelb) ereignisse.push({ min: (zl.joker ? 65 : 15) + Math.floor(r() * (zl.joker ? 28 : 76)), art: 'karte', karte: zl.karte || 'gelb', seite: zl.s, pid });
        }
        const benotet = zl.status === 'STARTER' || (zl.joker && r() < G.jokerMitNote);
        if (benotet) {
          const gegen = zl.s === 0 ? tore[1] : tore[0];
          const n = zl.sp.basis + (z.form[pid] ? z.form[pid].wert : 0)
            + (zl.sp.pos === 'GOALKEEPER' ? G.twNoteJeGegentor * gegen
              : -G.noteJeTordiff * Math.max(-3, Math.min(3, diff)) - G.noteJeTor * zl.tore - G.noteJeVorlage * zl.assists)
            + G.noteStreuung * normal(r) + (zl.karte ? 1 : 0);
          zl.note = Math.min(6, Math.max(1, Math.round(n * 2) / 2));
        }
        if (zl.status === 'STARTER' && zl.sp.pos === 'GOALKEEPER' && (zl.s === 0 ? tore[1] : tore[0]) === 0) zl.zuNull = true;
        // Verletzung im Spiel
        const pv = zl.status === 'STARTER' ? G.verletzungJeStart : zl.joker ? G.verletzungJeJoker : 0;
        if (pv && r() < pv) {
          const dauer = ausTabelle(r, G.verletzungDauer);
          z.verletzt[pid] = { seit: nr, bis: nr + dauer };
          ergebnis.verletzungen.push({ pid, dauer });
          ereignisse.push({ min: 1 + Math.floor(r() * 90), art: 'verletzung', seite: zl.s, pid });
        }
      }
      const benotete = Object.values(zeilen).filter(x => x.note != null);
      const beste = Math.min(...benotete.map(x => x.note));
      // bei gleicher Bestnote: Torschützen und Vorbereiter zuerst, Torhüter seltener (kicker 2020–2025: 63 % der Spieler des Spiels haben getroffen, 14 % Torhüter)
      const mvp = waehleGewichtet(r, benotete.filter(x => x.note === beste), x => (1 + G.mvpTor * x.tore + x.assists) * (x.sp.pos === 'GOALKEEPER' ? G.mvpTorwart : 1));
      if (mvp) mvp.mvp = true;
      for (const [pid, zl] of Object.entries(zeilen)) {
        zl.punkte = punkte(welt.formel, zl.sp.pos, zl);
        ergebnis.spieler[pid] = { status: zl.status, joker: !!zl.joker, note: zl.note ?? null, tore: zl.tore, assists: zl.assists,
          karte: zl.karte || null, gelb: !!zl.gelb, zuNull: !!zl.zuNull, mvp: !!zl.mvp, punkte: zl.punkte, verein: zl.sp.verein };
      }
      ereignisse.sort((a, b) => a.min - b.min);
      ergebnis.spiele.push({ heim: p.heim, gast: p.gast, tore, ereignisse });
    });
    return ergebnis;
  }

  function spieltag(welt, z) {
    const nr = z.nr + 1;
    if (z.vorbereitet !== nr) vorbereiten(welt, z);
    const st = simuliereSpieltag(welt, z, nr);
    for (const g of st.spiele) {
      const h = z.tabelle[g.heim], a = z.tabelle[g.gast];
      h.sp++; a.sp++; h.tf += g.tore[0]; h.tg += g.tore[1]; a.tf += g.tore[1]; a.tg += g.tore[0];
      if (g.tore[0] > g.tore[1]) { h.s++; a.n++; h.pkt += 3; z.sieglos[g.heim] = 0; z.sieglos[g.gast]++; }
      else if (g.tore[0] < g.tore[1]) { a.s++; h.n++; a.pkt += 3; z.sieglos[g.gast] = 0; z.sieglos[g.heim]++; }
      else { h.u++; a.u++; h.pkt++; a.pkt++; z.sieglos[g.heim]++; z.sieglos[g.gast]++; }
    }
    // Sperren, Gelbe Karten, Gedächtnis für die nächste Aufstellung
    st.sperren = [];
    for (const [pid, x] of Object.entries(st.spieler)) {
      if (x.karte === 'gelbrot' || x.karte === 'rot') {
        const d = x.karte === 'rot' ? welt.GRUND.sperreRot : welt.GRUND.sperreGelbRot;
        z.gesperrt[pid] = { bis: nr + d, grund: x.karte }; st.sperren.push({ pid, grund: x.karte, dauer: d });
      } else if (x.gelb) {
        z.gelb[pid] = (z.gelb[pid] || 0) + 1;
        if (z.gelb[pid] % welt.GRUND.gelbSperreAb === 0) { z.gesperrt[pid] = { bis: nr + 1, grund: 'gelb' }; st.sperren.push({ pid, grund: 'gelb', dauer: 1, anzahl: z.gelb[pid] }); }
      }
    }
    z.letzte = {};
    for (const [pid, x] of Object.entries(st.spieler)) z.letzte[pid] = { start: x.status === 'STARTER', note: x.note };
    for (const pid of Object.keys(welt.spieler)) {
      const x = st.spieler[pid], stt = x ? (x.status === 'STARTER' ? 'S' : 'B') : 'I';
      const zs = z.zust[pid] || (z.zust[pid] = { letzter: null, serieS: 0, serieB: 0, note: null, vorAusfall: null, ausfallL: 0, vorAnteil: welt.modell ? welt.modell.neuAnteil : 0.3 });
      if (stt === 'I' && zs.letzter !== 'I') zs.vorAusfall = zs.letzter;
      zs.ausfallL = stt === 'I' ? (zs.ausfallL || 0) + 1 : 0;
      zs.serieS = stt === 'S' ? zs.serieS + 1 : 0; zs.serieB = stt === 'B' ? zs.serieB + 1 : 0;
      zs.letzter = stt; zs.note = x ? x.note : null;
      if (stt !== 'I') { const a = z.zaehl[pid] || (z.zaehl[pid] = [0, 0]); a[1]++; if (stt === 'S') a[0]++; }
    }
    for (const g of st.spiele) {
      if (g.tore[0] > g.tore[1]) { z.serie[g.heim]++; z.serie[g.gast] = 0; }
      else if (g.tore[0] < g.tore[1]) { z.serie[g.gast]++; z.serie[g.heim] = 0; }
      else { z.serie[g.heim] = 0; z.serie[g.gast] = 0; }
    }
    for (const [pid, x] of Object.entries(st.spieler)) if (x.status === 'STARTER' || x.joker) {
      const a = z.stat[pid] || (z.stat[pid] = [0, 0]); a[0] += x.punkte; a[1]++;
    }
    st.schlagzeilen = schlagzeilen(welt, z, st);
    st.manager = {};
    for (const m of Object.values(z.manager)) {
      const a = m.aufstellung || autoAufstellung(welt, z, m.kader, nr);
      let p = 0; for (const pid of a.startelf) p += (st.spieler[pid] || {}).punkte || 0;   // nur die Startelf zählt
      m.gesamt += p; m.verlauf.push(p);
      st.manager[m.kurz] = { formation: a.formation, startelf: a.startelf.slice(), punkte: p };
    }
    z.spieltage.push(st); z.nr = nr;
    for (const m of Object.values(z.manager)) m.wechsel = 0;
    return st;
  }

  // ------------------------------------------------------------------ Schlagzeilen nach dem Spieltag
  function schlagzeilen(welt, z, st) {
    const r = zufall(z.startwert, 'presse', st.nr);
    const sp = pid => welt.paket.spieler[pid] || {}, v = id => (welt.paket.vereine[id] || {}).kurz || id;
    const pick = l => l[Math.floor(r() * l.length)];
    const imSpreeKader = pid => Object.values(z.manager).some(m => m.kader.includes(pid));
    const note = n => n.toFixed(1).replace('.', ',');
    const out = [], add = (gewicht, text, pid, verein, art) => out.push({ gewicht: gewicht + (pid && imSpreeKader(pid) ? 3 : 0) + r() * 0.5, text, pid, verein, art });
    const tab = Object.values(z.tabelle).sort((a, b) => b.pkt - a.pkt || (b.tf - b.tg) - (a.tf - a.tg) || b.tf - a.tf);
    for (const g of st.spiele) {
      const erg = `${g.tore[0]}:${g.tore[1]}`, H = welt.teams[g.heim], A = welt.teams[g.gast];
      const sieger = g.tore[0] > g.tore[1] ? 0 : g.tore[0] < g.tore[1] ? 1 : null;
      const ids = [g.heim, g.gast];
      if (sieger != null && Math.abs(g.tore[0] - g.tore[1]) >= 4)
        add(6, pick([`${v(ids[sieger])} schießt ${v(ids[1 - sieger])} mit ${erg} ab.`, `Kantersieg: ${v(ids[sieger])} überrollt ${v(ids[1 - sieger])} (${erg}).`]), null, ids[sieger]);
      if (sieger != null) {
        const st0 = welt.teams[ids[sieger]], st1 = welt.teams[ids[1 - sieger]];
        if ((st1.erwTore - st1.erwGegen) - (st0.erwTore - st0.erwGegen) > 0.9)
          add(7, pick([`Sensation: ${v(ids[sieger])} schlägt ${v(ids[1 - sieger])} ${erg}.`, `Überraschung des Spieltags: ${v(ids[sieger])} gewinnt bei ${v(ids[1 - sieger])}.`]), null, ids[sieger]);
      }
      for (const [pid, x] of Object.entries(st.spieler)) {
        if (!ids.includes(x.verein)) continue;
        const gegner = v(x.verein === g.heim ? g.gast : g.heim), n = sp(pid).name;
        if (x.tore >= 3) add(9, pick([`Dreierpack: ${n} trifft gleich ${x.tore}-mal gegen ${gegner}.`, `${n} schnürt einen Hattrick gegen ${gegner}.`]), pid, null, 'tore');
        else if (x.tore === 2) add(5, pick([`Doppelpack von ${n} gegen ${gegner}.`, `${n} schnürt den Doppelpack (${erg}).`, `Zweimal ${n}: ${gegner} bekommt ihn nicht in den Griff.`]), pid, null, 'tore');
        if (x.note != null && x.note <= 1.5 && x.tore < 2) add(6, pick([`${n} mit Bombenspiel – Note ${note(x.note)} gegen ${gegner}.`, `Überragend: ${n} bekommt eine ${note(x.note)}.`, `${n} spielt gegen ${gegner} wie entfesselt.`, `Glanzleistung von ${n} beim ${erg}.`, `${n} drückt dem Spiel gegen ${gegner} den Stempel auf.`]), pid, null, 'bomben');
        if (x.zuNull && x.note != null && x.note <= 2) add(4, pick([`${n} hält den Kasten sauber.`, `Weiße Weste für ${n} – Note ${note(x.note)}.`, `${n} ist gegen ${gegner} nicht zu überwinden.`]), pid, null, 'weste');
        if (x.note === 6) add(5, pick([`Rabenschwarzer Tag für ${n}: Note 6 gegen ${gegner}.`, `Zum Vergessen: ${n} bekommt gegen ${gegner} eine 6.`]), pid, null, 'sechs');
        if (x.joker && x.tore) add(4, pick([`Joker sticht: ${n} trifft nach Einwechslung.`, `Eingewechselt, getroffen: ${n} gegen ${gegner}.`]), pid, null, 'joker');
      }
    }
    for (const s of st.sperren) {
      const n = sp(s.pid).name;
      add(5, s.grund === 'gelb' ? `${n} sieht die ${s.anzahl}. Gelbe und fehlt gesperrt.` : `${n} fliegt vom Platz (${s.grund === 'rot' ? 'Rot' : 'Gelb-Rot'}) – ${s.dauer === 1 ? 'ein Spiel' : s.dauer + ' Spiele'} Sperre.`, s.pid);
    }
    for (const v0 of st.verletzungen) add(5, `${sp(v0.pid).name} verletzt sich – Ausfall ${v0.dauer === 1 ? 'für ein Spiel' : 'für ' + v0.dauer + ' Spiele'}.`, v0.pid);
    for (const id of Object.keys(z.serie)) {
      if (z.serie[id] === 4 || z.serie[id] === 6 || z.serie[id] === 8) add(4, `${v(id)} gewinnt zum ${z.serie[id]}. Mal in Folge.`, null, id);
      if (z.sieglos[id] === 5 || z.sieglos[id] === 8) add(4, `Krise: ${v(id)} seit ${z.sieglos[id]} Spielen ohne Sieg.`, null, id);
    }
    if (z.fuehrung && tab[0].id !== z.fuehrung && st.nr > 1) add(6, `Neuer Tabellenführer: ${v(tab[0].id)} übernimmt die Spitze.`, null, tab[0].id);
    z.fuehrung = tab[0].id;
    // Abwechslung: je Art nur wenige Meldungen, Spreeliga-Spieler bleiben vorn
    const grenze = { bomben: 2, weste: 1, tore: 3, joker: 1, sechs: 1 }, zaehler = {}, schon = new Set();
    return out.sort((a, b) => b.gewicht - a.gewicht).filter(h => !(h.pid && schon.has(h.pid)) && (h.pid ? schon.add(h.pid) : true)).filter(h => !h.art || (zaehler[h.art] = (zaehler[h.art] || 0) + 1) <= grenze[h.art]
      || (h.pid && imSpreeKader(h.pid) && zaehler[h.art] <= grenze[h.art] + 2));
  }

  function simuliereSaison(welt, startwert, opt) {
    const z = neueSaison(welt, startwert, opt);
    while (z.nr < z.ende) { vorbereiten(welt, z); spieltag(welt, z); }
    const tabelle = Object.values(z.tabelle).sort((a, b) => b.pkt - a.pkt || (b.tf - b.tg) - (a.tf - a.tg) || b.tf - a.tf);
    const spieler = {};
    for (const st of z.spieltage) for (const [pid, x] of Object.entries(st.spieler)) {
      const s = spieler[pid] || (spieler[pid] = { pid, punkte: 0, tore: 0, assists: 0 });
      s.punkte += x.punkte; s.tore += x.tore; s.assists += x.assists;
    }
    return { startwert: z.startwert, zustand: z, spieltage: z.spieltage, tabelle, manager: z.manager, spieler };
  }

  const api = { GRUND, bereite, neueSaison, vorbereiten, spieltag, simuliereSaison, autoAufstellung, wechsle,
    wechselKandidaten, kaderwert, verfuegbar, grund, erwartung, voraussichtlich, startChance, schnitt, kaderStatus, kaufPruefen, autoFuellen, restKosten, kaderWert, punkte, zufall, version: 'M3-5' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SpreeSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
