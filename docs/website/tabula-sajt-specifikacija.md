# TABULA · Specifikacija javnog sajta

> **Status:** nacrt v1, 15.12.2026.
> **Jezik sajta:** srpski, latinica, ijekavica. Sav tekst u ovom dokumentu pod navodnicima ili u blokovima „Tekst“ je konačan tekst za sajt, ne opis.
> **Izvori:** ponuda [`docs/proposal/tabula-ponuda.html`](../proposal/tabula-ponuda.html) (dizajn i brojke), poslovna specifikacija (`spec/business-spec`, posebno 01, 09, 12, 23, 24, 25, 26, 27), [`STATUS.md`](../../STATUS.md) (šta je zaista gotovo).
> **Pravilo:** sajt ne smije tvrditi ništa što aplikacija ne radi na dan objave. Svaka tvrdnja je u registru tvrdnji (§18) sa izvorom i statusom.

---

## 0. Ukratko

| | |
|---|---|
| **Šta je** | Jedna javna stranica (landing) i stranica „Privatnost“. |
| **Za koga** | Vlasnici i knjigovođe biroa (knjigovodstvenih agencija) u Republici Srpskoj koji vode knjige samostalnih preduzetnika (SP). Preduzetnici su sporedna publika: za njih postoji jedan kratak odjeljak (§11). |
| **Jedan cilj** | Posjetilac popuni zahtjev za pristup (poslovna spec 27). Svako primarno dugme na sajtu vodi tamo. |
| **Tri poruke** | 1) TABULA je **AI asistent** koji radi posao, ne softver koji treba puniti. 2) **Vi odlučujete**: AI predlaže, knjigovođa odobrava, ništa se ne dešava iza leđa. 3) **Podaci su zaštićeni** i to možemo dokazati, tačku po tačku. |
| **Ton** | Kao u ponudi: kratke rečenice, obraćanje sa „vi“, brojevi umjesto pridjeva, primjeri iz stvarnog posla (Upwork, 1002), a dobavljači i kupci u primjerima su izmišljeni (npr. Primjer Net d.o.o.), nikad stvarne firme. Bez riječi „revolucionarno“, „pametno rješenje“, „AI-powered“, „next-gen“. |

### 0.1 Rječnik za tekst sajta
| Koristi | Ne koristi | Napomena |
|---|---|---|
| SP, preduzetnik, „vaši SP-ovi“ | | Ponuda koristi i „klijent“ za SP-a; na sajtu je dozvoljeno, ali samo za SP-a. |
| kupac | klijent (za kupca SP-a) | Kupac je onaj kome SP izdaje fakturu. |
| biro, knjigovodstvena agencija | firma, kompanija | |
| AI asistent, AI kolega | robot, bot, radnik | „Asistent“ u naslovima, „kolega“ u tekstu o saradnji. Čovjek u računici je „zaposleni“, ne „radnik“ (odluka 18.12.2026). |
| knjigovođa | računovođa | Ponuda koristi „knjigovođa“. |
| izvod, račun, faktura, obrazac 1002 / 1007 | | Tačni nazivi, bez objašnjavanja knjigovođi šta je izvod. |
| bezbjednost podataka | sigurnost (dozvoljeno kao sinonim) | |
| KM | BAM | Iznosi u formatu `1.234,56`, brojke u fontu JetBrains Mono. |

---

## 1. Struktura stranice

| # | Sekcija | Sidro | Pozadina | Svrha |
|---|---|---|---|---|
| 1 | Hero | `#pocetak` | tamna (ink) | Ista kao naslovna strana ponude + dugme za zahtjev. |
| 2 | Podjela posla | `#sta-radi` | papir | Šta radi TABULA, šta ostaje vama. |
| 3 | Mjesec jednog SP-a | `#mjesec` | papir | Vremenska linija: od izvoda do poslatih obaveza. |
| 4 | Funkcije | `#funkcije` | bijela | Detaljan spisak svega što je pokriveno. |
| 5 | AI kolega | `#ai` | tamna | Kako AI odlučuje i kako uči. |
| 6 | Vi odlučujete | `#kontrola` | papir | Razbijanje straha: šta TABULA nikad ne radi sama. |
| 7 | Vaši podaci | `#podaci` | bijela | Bezbjednost i privatnost, konkretno. |
| 8 | Računica | `#racunica` | papir | 130 − 20 = 110, plata zaposlenog naspram 100 SP-ova. |
| 9 | Cijene | `#cijene` | papir | Cjenovnik iz ponude. |
| 10 | Kako počinjemo | `#pocetak-rada` | amber | Četiri koraka do prvog mjeseca. |
| 11 | Za preduzetnike | `#preduzetnici` | bijela | Kratko, za SP-a koji je stigao na sajt. |
| 12 | Pitanja | `#pitanja` | papir | Česta pitanja, sa naglaskom na AI i podatke. |
| 13 | Završni poziv i podnožje | | tamna | Posljednje dugme, kontakt, privatnost. |

Posebna stranica: `/privatnost` (obavještenje o privatnosti, §14.4).

### 1.1 Navigacija (ljepljiva, na vrhu)
- Lijevo: logo TABULA (isti simbol kao u ponudi), link na `#pocetak`.
- Sredina (desktop): „Funkcije“ · „AI“ · „Podaci“ · „Cijene“ · „Pitanja“.
- Desno: tekstualni link „Prijava“ (vodi na prijavu u aplikaciji) i dugme **„Zatražite pristup“** (amber).
- Nad herojem je navigacija prozirna, bijeli logo. Kad hero izađe iz ekrana, dobija pozadinu `--paper` sa donjom linijom `--line`, a logo postaje taman.
- Telefon (< 768 px): logo, dugme „Zatražite pristup“ (malo) i meni-ikona. Meni se otvara kao panel preko cijelog ekrana sa istim linkovima.

---

## 2. Vizuelni sistem

Sajt koristi **isti** vizuelni jezik kao ponuda. Vrijednosti se prepisuju iz `tabula-ponuda.html`, ne izmišljaju se nove.

### 2.1 Boje
| Token | Vrijednost | Upotreba |
|---|---|---|
| `--ink` | `#14151a` | Tamne sekcije (hero, AI, podnožje) |
| `--ink-2` | `#1d1f26` | Kartice na tamnoj pozadini |
| `--ink-line` | `#2c2e37` | Linije na tamnoj pozadini |
| `--paper` | `#f4f4f1` | Osnovna pozadina |
| `--surface` | `#ffffff` | Kartice, bijele sekcije |
| `--subtle` | `#f8f8f6` | Blage površine |
| `--line` / `--line-strong` | `#e7e6e1` / `#d6d5ce` | Linije |
| `--fg` / `--muted` / `--faint` | `#15171a` / `#5f646c` / `#8d9199` | Tekst |
| `--amber` / `--amber-soft` / `--amber-ink` | `#F2A541` / `#fbefd6` / `#9a5b00` | Naglasak, primarno dugme, „uči“ |
| `--accent` / `--accent-soft` / `--accent-line` | `#3446d4` / `#eceefc` / `#c6cbf3` | Ikone, „šta ostaje vama“ |
| `--green` / `--green-soft` | `#0f7a4f` / `#def3e8` | „Ostaje vam“, potvrđeno |

Kontrast mora biti najmanje 4,5:1 za tekst. `--faint` na `--paper` se koristi samo za tekst od 14 px naviše koji nije bitan (izvori, napomene).

### 2.2 Tipografija
- Tekst: **Inter Variable**. Sve brojke (iznosi, procenti, brojevi SP-ova, datumi): **JetBrains Mono Variable**, `font-variant-numeric: tabular-nums`, `letter-spacing: -0.02em` (klasa `.fig` iz ponude).
- Fontovi se poslužuju sa sajta (self-hosted woff2, latin i latin-ext zbog č, ć, š, ž, đ), ne sa Google Fonts.

| Element | Desktop | Telefon | Težina, razmak |
|---|---|---|---|
| H1 (hero) | 72 px / 1.06 | 40 px | 600, −0.03em |
| H2 (sekcija) | 44 px / 1.12 | 30 px | 600, −0.025em |
| H3 | 20 px | 18 px | 600, −0.01em |
| Lead | 20 px / 1.5 | 17 px | 400, `--muted` |
| Tekst | 17 px / 1.55 | 16 px | 400 |
| Eyebrow | 13 px, VELIKA SLOVA | 12 px | 600, 0.14em, `--amber-ink` (na tamnom `--amber`) |
| Velika brojka (statistika) | 64 px (prva u heroju 84 px) | 48 px (hero 64 px) | 500, JetBrains Mono |

### 2.3 Oblici i elementi
- Kartica: `--surface`, linija `1px --line`, radijus 16 px, unutrašnji razmak 24 px (telefon 20 px).
- Ikona u kvadratu: 34 px, radijus 9 px, `--accent-soft` pozadina, `--accent` linija (na tamnom: `#262832` i `--amber`). Set ikona je isti kao u ponudi (viewBox 24, linija 1.7, zaobljeni krajevi): `scan, bank, book, calc, mail, alert, gauge, invoice, bell, check, users, chat, cap, up, memo`. Za sajt se dodaju u istom stilu: `lock` (katanac), `shield` (štit), `eye` (pogled), `undo` (strelica nazad), `server` (server), `key` (ključ).
- Primarno dugme: pozadina `--amber`, tekst `--ink`, 600, visina 52 px (telefon 48 px, puna širina), radijus 12 px. Hover: tamnija amber (`#e69a33`). Fokus: prsten 2 px `--accent` sa razmakom 2 px.
- Sekundarno dugme: providno, linija `1px` (na tamnom `--ink-line`, na svijetlom `--line-strong`), isti oblik.
- Širina sadržaja: najviše 1200 px, bočni razmak 32 px (telefon 20 px). Vertikalni razmak između sekcija 120 px (telefon 72 px).
- Lomne tačke: telefon < 768 px, tablet 768 do 1023 px, desktop ≥ 1024 px.

### 2.4 Pokret
- Jedina animacija u heroju: isprekidane linije toka u ilustraciji polako „teku“ (pomjeranje `stroke-dashoffset`, 6 s, beskonačno). Sjaj oko asistenta lagano pulsira (opacity 0.25 do 0.35, 4 s).
- Sekcije se pojavljuju bez efekata ili sa kratkim pomakom (8 px, 300 ms) jednom.
- Uz `prefers-reduced-motion: reduce` nema nikakve animacije.

---

## 3. Sekcija 1 · Hero (`#pocetak`)

**Polazi od naslovne strane ponude:** ista tamna pozadina, isti tekst, ista ilustracija i isti red sa tri brojke. Razlike (odluka 15.12.2026): okvir „Radnik koji uči“ se ne prikazuje, ilustracija stoji desno od teksta, i dodat je red sa dugmadima ispod uvoda (sajt ima cilj koji štampana ponuda nema).

### 3.1 Redoslijed elemenata (odozgo)
1. Navigacija (§1.1), bijeli logo visine 48 px.
2. **AI pločica** umjesto eyebrowa: zaobljena, amber ivica `rgba(242,165,65,0.5)`, pozadina `rgba(242,165,65,0.09)`; lijevo amber čip sa ikonom iskre i riječju „AI“, desno tekst (14 px, `#e6e7ea`).
3. H1 u dva reda; drugi red u `--amber`.
4. Uvod (lead), `#b4b7c0`, najviše 640 px širine.
5. **Novo:** red sa dva dugmeta i rečenicom ispod njih.
6. Ilustracija toka (dokumenti → TABULA → rezultati): na desktopu (≥ 1024 px) u desnoj koloni, uz tekst (kolone 1,4 : 1, vertikalno centrirano); ispod tog širine ispod dugmadi.
7. Red sa tri brojke, preko cijele širine, odvojen gornjom linijom `--ink-line`, brojke odvojene uspravnim linijama. Prva brojka je amber i najveća.

### 3.2 Tekst
Hero mora odmah reći dvije stvari: da je ovo **AI asistent** i da je **za SP-ove** (odluka 15.12.2026). Zato su obje u naslovu, u pločici i na ilustraciji.

- AI pločica: „AI“ · „Za agencije koje vode samostalne preduzetnike u RS“
- H1: „Ovo nije softver.“ / „Ovo je AI asistent za vaše SP-ove.“ („za vaše SP-ove.“ se ne lomi u dva reda.)
- Uvod: „TABULA za vašu agenciju vodi knjige samostalnih preduzetnika: od bankovnog izvoda do obrasca 1002 i emaila klijentu. Vama ostaje pregled i odobrenje, a možete voditi 200 ili 300 SP-ova bez novog zapošljavanja.“
- Dugmad: **„Zatražite pristup“** (primarno) · „Pogledajte šta radi“ (sekundarno, skroluje na `#sta-radi`).
- Ispod dugmadi, `--faint`, 14 px: „Javljamo se u roku od jednog radnog dana. Prvi mjesec je besplatan.“
- Ilustracija, ulazi: „ULAZNI RAČUN“, „IZVOD SP-a“, „FAKTURA SP-a“. U sredini, ispod logotipa, amber oznaka „AI ASISTENT“. Izlazi: „Knjige SP-a vođene · KPR, KR, KPO, PDV · upareno“, „Obrasci 1002 i 1007 · doprinosi i porez obračunati“, „Email svakom SP-u · obaveze, uplatnice, faktura“.
- Brojke:
  - „**95%**“ · „posla oko malih SP-ova završava TABULA, a oko 90% kod velikih“
  - „**20 KM**“ · „košta TABULA za malog SP-a, kojem naplaćujete oko 130 KM“
  - „**1 mjesec**“ · „probnog perioda je besplatan, prije bilo kakve obaveze“

### 3.3 Ilustracija
- Dvije verzije istog crteža, iste boje i isti tekst. Simbol logotipa u sredini je isti `#logo-cut` maskirani kvadrat sa amber tačkom.
  - **Uspravna** (`viewBox="0 0 360 440"`): tri dokumenta u redu na vrhu, isprekidane linije prema asistentu u sredini, ispod njega tri izlazne kartice jedna ispod druge. Koristi se na desktopu u desnoj koloni (najviše 460 px širine) i na telefonu preko cijele širine.
  - **Široka** (SVG iz ponude, `viewBox="0 0 720 250"`): na tabletu (768 do 1023 px), ispod dugmadi, do širine sadržaja.
- **Animacija** (mora biti jasno vidljiva, ne samo nagoviještena):
  - isprekidane linije teku prema asistentu i od njega (2,5 s);
  - amber tačke putuju linijama: od svakog dokumenta do asistenta, pa od asistenta do rezultata, jedna za drugom;
  - isprekidani amber prsten oko asistenta se polako okreće (14 s), sjaj iza njega pulsira (3 s);
  - dokumenti lagano lebde gore-dolje, svaki u svom ritmu;
  - ivica izlaznih kartica redom zasvijetli amber, jedna po jedna, kao da rezultati izlaze.
  - Uz `prefers-reduced-motion: reduce` sve stoji, a tačke se ne prikazuju.
- SVG ima `role="img"` i `aria-label`: „Skenirani računi, bankovni izvodi i fakture ulaze u TABULU, a izlaze vođene knjige, obrasci 1002 i 1007 i email klijentu.“

### 3.4 Telefon
- Redoslijed isti. Dugmad jedno ispod drugog, puna širina.
- Tri brojke jedna ispod druge, svaka sa gornjom linijom umjesto uspravne.

---

## 4. Sekcija 2 · Podjela posla (`#sta-radi`)

Prenosi drugu stranu ponude u web oblik.

- Eyebrow: „Podjela posla“
- H2: „TABULA radi posao. Vama ostaje pregled i odobrenje.“
- Uvod: „Za svakog SP-a, svakog mjeseca, i svaki mjesec uz manje vaše intervencije.“

**Dvije kartice jedna pored druge** (na telefonu jedna ispod druge):
- Isprekidana, svijetla: oznaka „SOFTVER“ · „Traži čovjeka koji će ga puniti i voditi.“
- Tamna: oznaka „TABULA“ (amber) · „Posao radi sama. Vi pregledate i odobrite.“

**Četiri grupe** (kartice sa brojem i naslovom lijevo, stavkama desno; četvrta u amber tonu):

| # | Naslov | Stavke |
|---|---|---|
| 01 | Knjiži | Čita skenirane račune i fakture, i kad svaki izgleda drugačije · Čita bankovne izvode i knjiži promete · Vodi knjige SP-a |
| 02 | Prati obaveze | Računa mjesečne obaveze i priprema obrasce 1002 i 1007 · Šalje klijentu email sa obavezama, obrascima i uplatnicama · Upozorava na neplaćene poreze i doprinose · Upozorava kad se SP približi limitu od 100.000 KM prometa |
| 03 | Naplaćuje vaše usluge | Šalje klijentu fakturu za vaše knjigovodstvene usluge · Prepoznaje kad je vaša usluga plaćena i javlja kad nije |
| 04 | Uči svaki dan | Pamti svaku vašu ispravku i sljedeći put knjiži isto, bez pitanja · Što nauči na jednom SP-u, predlaže i kod ostalih vaših SP-ova |

**Plava traka „Šta ostaje vama“:** velika brojka „5%“ · „posla ostaje knjigovođi kod malih SP-ova, i sve manje kako TABULA uči“. Tri stavke sa kvačicom: „Pregleda ono što je TABULA pripremila“ · „Odobri i potpiše“ · „Rješava izuzetke i pitanja klijenta“.

---

## 5. Sekcija 3 · Mjesec jednog SP-a (`#mjesec`)

Cilj: knjigovođa vidi svoj mjesec, korak po korak, i gdje je on u njemu.

- Eyebrow: „Kako izgleda mjesec“
- H2: „Od izvoda do poslatih obaveza, bez prepisivanja.“

**Vremenska linija** (desktop vodoravno, pet tačaka; telefon uspravno). Svaka tačka: kada, ko, šta.

| Kada | Šta se dešava | Ko |
|---|---|---|
| Tokom mjeseca | Izvodi i računi stižu na email adresu vašeg biroa ili ih prevučete u aplikaciju. TABULA sama prepozna kojem SP-u pripadaju. | TABULA |
| Čim izvod stigne | Pročita ga, provjeri saldo i upari svaku stavku: uplatu kupca sa fakturom, porez i doprinose sa obavezom, vašu naknadu, poznatog dobavljača sa kategorijom troška. Plaćene fakture idu u knjigu prihoda. | TABULA |
| 1. u mjesecu | Obračuna doprinose, porez na dohodak i vašu naknadu za prethodni mjesec. Pripremi obrasce 1002 i 1007 i uplatnice. | TABULA |
| Do 5. u mjesecu | Odgovorite na ono malo pitanja što je ostalo. Kliknete „Pošalji svima“: svaki SP dobija email sa iznosima, uplatnicama i obrascima. XML za e-prijavu preuzimate jednim klikom za sve SP-ove. | **Vi** |
| 10. i 20. | Rokovi za porez i doprinose. Sljedeći izvod sam prepozna uplate i zatvori obaveze. Ako nešto nije plaćeno, javlja vam. | TABULA |

**Kartica „Vaš minut po SP-u“** (desno od linije ili ispod nje), prikaz kao mali ekran aplikacije:

> Izvod za mart · **41 automatski · 1 za potvrdu**
> Uplata 350,00 KM · UPWORK → Prihod (usluge)? `Enter`

Tekst ispod: „Kad TABULA upozna vaše SP-ove, obično ostane jedno ili dva pitanja po izvodu. Odgovor je jedan klik, a TABULA ga pamti.“

---

## 6. Sekcija 4 · Funkcije (`#funkcije`)

**Malo teksta, mnogo slike** (odluka 15.12.2026). Svaka funkcija je kartica sa malom ilustracijom ekrana, naslovom i **jednom** rečenicom. Detalji (izvori, pravila) su u registru tvrdnji (§18), ne na sajtu.

- Eyebrow: „Funkcije“
- H2: „Sve što treba za knjige SP-a, na jednom mjestu.“
- Uvod: „Za male preduzetnike sa paušalnim porezom i za veće koji vode poslovne knjige i u PDV-u su.“

### 6.1 Raspored
- Mreža kartica („bento“): desktop 3 kolone, tablet 2 (praznine se popunjavaju), telefon 1. Široke kartice zauzimaju 2 kolone.
- Kartica: radijus 18 px. **Kartice su u boji**, da se susjedne lako razlikuju: tamna (`--ink`, bijeli naslov), plava (`--accent-soft`), zelena (`--green-soft`), amber (`--amber-soft`) i jedna neutralna (`--subtle`). Redom: 1 tamna, 2 plava, 3 zelena, 4 plava, 5 amber, 6 tamna, 7 zelena, 8 plava, 9 amber, 10 zelena, 11 neutralna; dvije susjedne kartice nikad nisu iste boje. Gore bijela „scena“ visine 210 px sa ilustracijom (na telefonu najmanje 190 px), ispod naslov (19 px) i jedna rečenica (`--muted`, najviše ~12 riječi).
- Ilustracije su mali crteži ekrana aplikacije u HTML/CSS-u (ne slike), u bojama sajta, sa brojkama u JetBrains Mono. Dekorativne su (`aria-hidden`), jer rečenica ispod nosi poruku.
- Ispod mreže: „Imena i iznosi na slikama su primjeri.“

### 6.2 Kartice

| # | Širina | Naslov | Rečenica | Ilustracija |
|---|---|---|---|---|
| 1 | 2 | Dokumenti stižu sami | Izvodi i računi stižu na email biroa i sami nađu svog SP-a. | Tri reda pristigle pošte (pošiljalac, fajl) → oznaka SP-a; treći red od nepoznatog pošiljaoca → „Čeka vaše odobrenje“ (amber). |
| 2 | 1 | Čita dokumente | Skeniran račun postaje podaci. Nesigurna polja su označena. | Nakrivljen papir računa i tri pročitana polja (dobavljač, broj, iznos); polje iznosa ima amber ivicu „provjerite“. |
| 3 | 1 | Upari i proknjiži | Svaka stavka izvoda nađe svoju fakturu, obavezu ili trošak. | Kartica stavke izvoda i kartica fakture spojene zelenom linijom, ispod „Plaćeno · u knjizi prihoda“. |
| 4 | 1 | Vodi knjige | Knjiga prihoda za male, sve četiri knjige i PDV za veće. | Pet knjiga kao stubići: KPR, KR, KPO, KSS (nijanse ink) i PDV (amber). |
| 5 | 1 | Upozorava na vrijeme | Limit od 100.000 KM, PDV prag, rokovi i neplaćeno. | Promet „82.140 / 100.000 KM“, traka sa oznakama 80% i 90%, oznaka „Limit blizu: javljeno vama i SP-u“. |
| 6 | 2 | Obaveze i obrasci | Doprinosi, porez, 1002, 1007 i uplatnice. Jedan klik i svi SP-ovi dobiju email. | Tri sličice obrazaca (1002, 1007, Uplatnice) i panel „Pošalji svima (42)“ sa trakom napretka „41 poslato · 1 u toku“. |
| 7 | 1 | Fakture preduzetnika | Izdaje, šalje kupcu i sama zna kad je plaćena. | Mala faktura sa zelenim pečatom „PLAĆENO“. |
| 8 | 2 | Mjesečni pregled | Svi vaši SP-ovi na jednom ekranu. Odmah vidite šta čeka vas. | Četiri reda SP-ova sa stanjem: Poslato, 1 pitanje, Spremno za slanje, Čeka izvod. |
| 9 | 1 | Naplata vaše usluge | Vaša faktura ide uz obaveze, a uplatu prepozna sama. | Dva reda naknade biroa: mart „Plaćeno“, april „Čeka“. |
| 10 | 1 | Tim i preduzetnici | Svako vidi samo svoje SP-ove. Preduzetnik, po pozivu, samo sebe. | Tri avatara sa ulogama: Vlasnik, Knjigovođa, Preduzetnik. |
| 11 | 2 | I još | Sitnice koje inače pojedu dan. | Oznake: Kalkulatori poreza i doprinosa · Izvoz svih podataka · Knjižno odobrenje · Devizne uplate po kursu CBBiH · Prepoznaje duplikate · Poništavanje svake odluke · Dnevnik aktivnosti · Kasni izvod preračuna mjesec. |

- Na telefonu redovi pošte u kartici 1 ne prikazuju strelicu ni ime fajla, da adresa i oznaka SP-a stanu.
- Svaka kartica i oznaka u kartici 11 podliježe registru tvrdnji (§18): ako tvrdnja nema „Da“, kartica ili oznaka se sakriva.

> **Napomena za izradu:** „Knjigovođa“ na sajtu, „Računovođa“ u aplikaciji kao oznaka autora. Prije objave uskladiti (§19, P-08).

---

## 7. Sekcija 5 · AI kolega (`#ai`)

Tamna sekcija (`--ink`), kao hero. Ovo je glavna sekcija sajta poslije heroja.

- Eyebrow: „AI kolega“
- H2: „Kolega koji ne zaboravlja nijednu vašu odluku.“
- Uvod: „TABULA nije jedan veliki AI koji pogađa. To su tri sloja, i AI je posljednji. Prvo idu brojevi i pravila, zatim ono što ste je naučili, a tek onda AI, i to samo kao prijedlog.“

### 7.1 Tri sloja (tri kartice u redu, `--ink-2`, sa brojem 01 do 03 u amber boji)

**01 · Brojevi i pravila**
„Broj fakture i iznos na uplati, šifra uplate poreza i doprinosa, broj računa vašeg biroa. Kad se sve poklapa, TABULA knjiži sama. Ovdje nema pogađanja i nema AI-ja.“

**02 · Ono što ste je naučili**
„Jednom kažete da je Primjer Net trošak za internet. Sljedeći put TABULA to knjiži sama. Kvačica ‚Zapamti za slične‘ je uključena, pa ne morate ništa posebno raditi.“

**03 · AI predlog za nepoznato**
„Za ono što vidi prvi put, AI predloži odgovor i objasni zašto, na našem jeziku. Prepoznaje kupca iz imena uplatioca, predlaže kategoriju troška i nalazi broj fakture i kad piše ‚rn 14 od 03.11.‘. **Predlog je uvijek pitanje za vas, nikad odluka.**“

### 7.2 Pravilo koje se ističe (velika amber rečenica preko cijele širine)
> „100% ili pita.“
Ispod, `#a5a8b2`: „TABULA knjiži sama samo kad je sigurna po unaprijed zadatim pravilima. Sve ostalo dolazi kod vas kao pitanje sa prijedlogom.“

### 7.3 Primjer pitanja (mali ekran aplikacije na tamnoj pozadini)
> **Za potvrdu** · Izvod 03/2026 · Marko Marković SP
> Isplata 1.240,00 KM · PRIMJER NET DOO
> Prijedlog: Trošak · Internet i telefon
> *Iznos neuobičajen za ovog dobavljača: 1.240,00, obično 40 do 60.*
> [Potvrdi] [Promijeni]

Tekst pored: „Kad iznos odstupa od uobičajenog, TABULA ne knjiži sama ni ono što je već naučila. Pita vas.“

### 7.4 Kako uči (traka sa četiri koraka, strelice između)
1. „Vi odgovorite jednom.“
2. „TABULA zapamti pravilo za tog SP-a.“
3. „Sljedeći put knjiži sama.“
4. „Kad isto naučite kod tri SP-a, predlaže to i ostalima. Kod drugih SP-ova samo predlaže, ne knjiži sama.“

### 7.5 Kad pogriješi (dvije kartice)
- **„Poništite jednim klikom.“** „Poništavanje vraća sve: fakturu, knjigu prihoda, trošak, obavezu. Pravilo koje je pogriješilo prestaje da radi samo, dok ga ponovo ne potvrdite.“
- **„Kad AI nije dostupan, posao ide dalje.“** „Pravila i brojevi rade i bez njega. Dobićete samo nešto više pitanja, bez greške i bez čekanja.“

---

## 8. Sekcija 6 · Vi odlučujete (`#kontrola`)

Ova sekcija postoji da razbije strah: od greške, od gubitka kontrole i od toga da AI zamijeni knjigovođu.

- Eyebrow: „Kontrola“
- H2: „AI ne zamjenjuje knjigovođu. Oslobađa ga prepisivanja.“
- Uvod: „Potpis, odgovornost i odnos sa preduzetnikom ostaju vaši. TABULA preuzima ono što niko ne voli: prepisivanje, uparivanje i slanje.“

### 8.1 „Šta TABULA nikad ne radi sama“ (lista sa ikonom `lock`, dvije kolone)
- „Ne predaje prijave Poreskoj upravi. Pripremi obrasce i XML, a predajete vi.“
- „Ne šalje preduzetnicima obaveze dok vi ne kliknete ‚Pošalji svima‘.“
- „Ne knjiži skenirani račun ili fakturu dok ih ne potvrdite.“
- „Ne otvara nove kupce, fakture ni kategorije. AI samo pokazuje na postojeće, a novo predloži da vi otvorite.“
- „Ne uvozi poštu od pošiljalaca koje niste odobrili.“
- „Ne mijenja tiho mjesec koji ste poslali. Ako kasni izvod nešto promijeni, vidite tačno šta.“
- „Ne knjiži sama ono što je naučila kad iznos odstupa od uobičajenog.“

### 8.2 „Uvijek vidite“ (tri kartice sa ikonom `eye`)
- **Ko je šta uradio.** „Uz svaku knjigu i odluku piše: knjigovođa, preduzetnik ili automatski.“
- **Zašto.** „Uz svaki prijedlog stoji objašnjenje, na našem jeziku.“
- **Šta se promijenilo.** „Dnevnik promjena čuva svaku izmjenu: šta je bilo prije, šta poslije, ko i kada. Ne može se mijenjati ni brisati.“

### 8.3 „Vi postavljate tempo“
„Na početku TABULA prije knjiženja svakog izvoda pokaže pregled: ‚38 automatski · 4 za potvrdu‘. Tek kad joj vjerujete, možete uključiti knjiženje bez pregleda. Isto važi za sve: novo se uključuje kad vi odlučite.“

---

## 9. Sekcija 7 · Vaši podaci (`#podaci`)

- Eyebrow: „Bezbjednost podataka“
- H2: „Podaci vaših preduzetnika ostaju vaši.“
- Uvod: „Bez opštih obećanja. Ovo je tačno ono što radimo.“

### 9.1 Šest kartica (tri u redu na desktopu, ikona u kvadratu, naslov, dva do tri reda teksta)

| Ikona | Naslov | Tekst |
|---|---|---|
| `shield` | **AI vidi samo minimum** | „AI dobija samo ono što mu treba za prijedlog: datum, iznos, naziv uplatioca i opis sa izvoda. Nikad JMBG, nikad brojeve računa fizičkih lica. Koristimo AI kompanije Anthropic preko poslovnog API-ja, koji ne uči na vašim podacima.“ |
| `lock` | **Svaki biro je zaključan za sebe** | „Odvajanje biroa je ugrađeno u samu bazu podataka, ne samo u aplikaciju. Ni greška u programu ne može pokazati podatke jednog biroa drugom. Preduzetnik vidi samo svoje.“ |
| `key` | **Osjetljivo je šifrovano** | „JMBG i privatne adrese su šifrovani u bazi i skriveni na ekranu. Svako otkrivanje se bilježi.“ |
| `users` | **Prijava koju kontrolišete** | „Dvostepena prijava za svakog člana tima, a biro je može učiniti obaveznom. Sesija se zatvara nakon 12 sati neaktivnosti. Email upozorenje na prijavu sa novog uređaja.“ |
| `server` | **Serveri u Evropskoj uniji** | „Aplikacija i baza rade na serverima u EU. Rezervne kopije pravimo svaki dan.“ |
| `mail` | **Email bez rizika** | „Čitamo samo priloge, nikad tekst poruke. Svaki prilog se provjerava na viruse. Provjeravamo da je poruka zaista poslana sa adrese pošiljaoca. Zapis o emailu se briše nakon 90 dana.“ |

### 9.2 Traka „Ko je vlasnik podataka“ (svijetla kartica, preko cijele širine)
„Vaš biro je rukovalac podacima svojih preduzetnika, a TABULA je obrađivač. Ugovor o obradi podataka prihvatate pri registraciji. Knjige i dokumenti se čuvaju 10 godina, kako zakon traži. Ako odete, sve izvozite, a knjige ostaju dostupne samo za čitanje.“

### 9.3 Link
„Sve detalje pročitajte u obavještenju o privatnosti →“ (`/privatnost`).

---

## 10. Sekcija 8 · Računica (`#racunica`)

Prenosi treću stranu ponude.

- Eyebrow: „Računica“
- H2: „Od 130 KM koje naplatite malom SP-u, TABULA košta 20 KM.“

**Dvije kartice sa jednačinom** (brojke u JetBrains Mono, TABULA u `--amber-ink`, ostatak u `--green`, ispod traka sa udjelom):
- „Mali SP“: 130 KM naplatite − 20 KM TABULA = 110 KM ostaje vama · „TABULA je 15% onoga što naplatite.“
- „Veliki SP u PDV sistemu“: 230 − 35 = 195 · „TABULA je 15% onoga što naplatite.“

**Grafikon** (vodoravne trake, isto kao ponuda): 20, 30, 50 (istaknuto) i 150 SP-ova, sa iznosom naplaćenog, dijelom TABULE i iznosom koji ostaje. Vrijednosti iz ponude, bez promjena. Ispod napomena iz ponude o cijenama u Banjoj Luci i miksu pola malih, pola velikih.
Na telefonu se grafikon pretvara u četiri reda: broj SP-ova, „naplaćeno / TABULA“ u jednom redu teksta, iznos koji ostaje desno.

**Dvije kartice:**
- Tamna: „Jedna plata ili 100 SP-ova“ · Novi zaposleni 3.430 KM bruto mjesečno naspram TABULA 2.475 KM mjesečno za 100 SP-ova · izvor ispod (RZS RS, juli 2026, naš obračun bruto iznosa).
- Svijetla: „Na platu zaposlenog dolazi još“: laptop i licence, kancelarija, struja i internet, topli obrok i prevoz, bolovanja, godišnji odmor · „TABULA ovih troškova nema.“

---

## 11. Sekcija 9 · Cijene (`#cijene`)

Prenosi četvrtu stranu ponude.

- Eyebrow: „Cijena“
- H2: „Plaćate po SP-u mjesečno. Što više SP-ova, to niža cijena za sve.“

**Tri kartice** (treća tamna):
| Naziv | Broj SP-ova | Popust | Mali SP | Veliki SP |
|---|---|---|---|---|
| Početak | do 20 | bez popusta | 20 KM | 35 KM |
| Rast | 21 do 100 | 10% na sve SP-ove | 18 KM | 31,50 KM |
| Obim | preko 100 | 20% na sve SP-ove | 16 KM | 28 KM |

Ispod: definicije malog i velikog SP-a i rečenica „Cijene su mjesečne, po SP-u. Plaćate samo SP-ove koje TABULA vodi.“

**Tamna kartica „Uključeno u cijenu“** sa pet stavki iz ponude: onboarding vaših klijenata, obuka tima, novi formati dokumenata, podrška u radu, integracija sa Poreskom upravom čim se za to stvore uslovi.

**Dvije kartice na dnu:** amber „1 mjesec besplatno“ (tekst iz ponude) i svijetla „12 za 10“ (godišnja uplata).

Ispod kartica, dugme **„Zatražite pristup“**.

---

## 12. Sekcija 10 · Kako počinjemo (`#pocetak-rada`)

Amber pozadina (`--amber`, tekst `--ink`), kao završni okvir ponude.

- Eyebrow: „Kako počinjemo“
- H2: „Ne puštamo vas samog u praznu aplikaciju.“
- Uvod: „Aplikaciju podešavamo zajedno s vama. Zato ne postoji dugme ‚Registruj se‘, nego ‚Zatražite pristup‘.“

**Četiri koraka** (velika brojka, naslov, rečenica):
1. **„Zatražite pristup“** · „Dva minuta. Ime, biro, telefon i koliko SP-ova vodite. Bez lozinke.“
2. **„Javimo se u roku od jednog radnog dana“** · „Telefonom, Viberom, WhatsApp-om ili emailom, kako izaberete.“
3. **„Podesimo zajedno“** · „Mi unosimo vaše SP-ove i njihovo početno stanje i pokažemo vašem timu kako se pregleda i odobrava.“
4. **„Mjesec dana besplatno“** · „Vidite koliko TABULA zaista završava na vašim SP-ovima, pa tek onda odlučujete.“

Dugme **„Zatražite pristup“** (ovdje tamno: pozadina `--ink`, tekst bijeli, jer je sekcija amber).

---

## 13. Sekcija 11 · Za preduzetnike (`#preduzetnici`)

Kratka sekcija za SP-a koji je stigao na sajt (preko poziva svog biroa ili preporuke).

- H2 (manji, 32 px): „Vi ste preduzetnik?“
- Tekst: „TABULA koristi vaš knjigovodstveni biro. Ako vaš biro radi u TABULI, pozvaće vas emailom i dobićete svoju prijavu: vidjećete svoje fakture, troškove, obaveze i koliko ste blizu limita, a fakture možete izdavati i sami. Izvode i račune šaljete emailom na adresu biroa, bez aplikacije.“
- Link (ne primarno dugme): „Preporučite TABULU svom knjigovođi“ · otvara `mailto:` bez primaoca, sa predmetom „TABULA, AI asistent za knjigovodstvo SP-ova“ i kratkim tekstom sa linkom na sajt.

---

## 14. Sekcija 12 · Pitanja (`#pitanja`)

Harmonika (`<details>`), prvo pitanje otvoreno. Pitanja su poredana od straha ka praktičnom.

1. **„Hoće li AI pogriješiti u knjigama?“** „TABULA knjiži sama samo kad je sigurna po zadatim pravilima: broj fakture i iznos, šifra uplate, pravilo koje ste vi potvrdili. AI samo predlaže, a predlog je uvijek pitanje za vas. Ako ipak nešto poništite, pravilo prestaje da radi samo.“
2. **„Da li AI zamjenjuje knjigovođu?“** „Ne. Zamjenjuje prepisivanje. Pregled, potpis, savjet preduzetniku i odgovornost ostaju vama. Razlika je u tome što sa istim timom možete voditi mnogo više SP-ova.“
3. **„Gdje su podaci i ko ih vidi?“** „Na serverima u Evropskoj uniji. Vidi ih samo vaš biro, svaki knjigovođa samo SP-ove koji su mu dodijeljeni, a preduzetnik samo svoje. Odvajanje je ugrađeno u bazu podataka.“
4. **„Šta tačno dobija AI?“** „Za stavke izvoda koje ne prepozna: datum, iznos, valutu, naziv uplatioca ili primaoca, opis i poziv na broj, uz spisak otvorenih faktura, kupaca i kategorija tog SP-a. Nikad JMBG i nikad brojeve računa fizičkih lica. AI ne uči na vašim podacima.“
5. **„Šta ako AI ne radi?“** „Posao ide dalje. Pravila i brojevi rade bez AI-ja, dobićete samo nešto više pitanja.“
6. **„Moramo li mijenjati način na koji preduzetnici šalju dokumente?“** „Ne morate. Mogu i dalje slati vama, a vi ih prevučete u TABULU. Ako žele, šalju direktno na email adresu biroa i dokumenti se sami raspoređuju.“
7. **„Šta je sa SP-ovima koji su već usred godine?“** „Pri unosu SP-a upisujemo početno stanje: prihod od početka godine, posljednji broj fakture i već plaćene obaveze. Limit i porez su tačni od prvog dana.“
8. **„Radi li za veće preduzetnike i PDV?“** „Da. Pored knjige prihoda vodi knjigu rashoda, knjigu potraživanja i obaveza i knjigu stalnih sredstava, i obračunava PDV.“
9. **„Da li predaje prijave Poreskoj upravi?“** „Ne. Priprema obrasce 1002 i 1007 i XML za e-prijavu, a predajete vi. Direktnu vezu sa Poreskom upravom dodajemo besplatno čim se za to stvore uslovi.“
10. **„Šta ako odlučimo da prestanemo?“** „Izvozite sve: knjige, fakture, izvode sa odlukama i originalne dokumente. Knjige ostaju dostupne samo za čitanje 10 godina, bez naplate.“
11. **„Zašto ne mogu odmah da se registrujem?“** „Zato što prvi dan radimo zajedno. Knjigovođa koji sam otvori praznu aplikaciju izgubi vrijeme. Vama se javljamo u roku od jednog radnog dana.“
12. **„Koliko traje uvođenje?“** „Unos SP-ova i obuku radimo mi. Vaš tim počinje rad na probnom mjesecu bez dodatnog posla.“

### 14.4 Stranica „Privatnost“ (`/privatnost`)
Obavještenje o privatnosti za: (a) posjetioce sajta i (b) zahtjeve za pristup (poslovna spec 27.10: svrha je odgovor na zahtjev, osnov je saglasnost iz forme, odbijeni i neiskorišćeni zahtjevi se brišu nakon 12 mjeseci, brisanje na zahtjev odgovorom na bilo koji email). Ista verzija obavještenja kao u aplikaciji; forma za zahtjev pamti verziju koju je osoba prihvatila, pa sajt i aplikacija moraju pokazivati isti tekst i isti broj verzije. Tekst piše pravnik; ova specifikacija ga ne sadrži.

---

## 15. Sekcija 13 · Završni poziv i podnožje

**Završni poziv** (tamno, centrirano):
- H2: „Probajte svog AI asistenta mjesec dana, besplatno.“
- Tekst: „Ostavite podatke, a mi ćemo vam se javiti u roku od jednog radnog dana.“
- Dugme **„Zatražite pristup“**.

**Podnožje** (tamno, `--ink-line` gornja linija, 14 px, `#8a8d97`):
- Lijevo: logo i „TABULA · AI asistent za knjigovodstvo SP-ova“.
- Sredina: linkovi na sekcije.
- Desno: „Prijava“, „Privatnost“, kontakt email (P-04).
- Red ispod: „© 2026 TABULA“ i naziv pravnog lica koje stoji iza proizvoda (P-04).

---

## 16. Zahtjev za pristup: veza sa aplikacijom

- Svako dugme „Zatražite pristup“ vodi na `{APP_URL}/request-access` (poslovna spec 27.4). Forma, pravila, zaštita od spama, potvrda i email operateru žive **samo u aplikaciji**. Sajt nema svoju formu i ne čuva nikakve lične podatke.
- Razlog: jedna forma, jedna verzija pravila i jedno obavještenje o privatnosti. Forma na sajtu bi dupla sve to.
- Tekst sajta mora odgovarati formi: polja su ime, prezime, email, telefon, naziv biroa, grad (nije obavezan), broj SP-ova (1-10, 11-30, 31-60, 61-100, 100+), čime trenutno radite (nije obavezno), željeni kontakt (telefon, Viber, WhatsApp, email), poruka (nije obavezna) i saglasnost. Zato sajt smije reći „bez lozinke“ i „dva minuta“.
- Obećanje „javljamo se u roku od jednog radnog dana“ je isto kao na formi i u potvrdi (27.4, R-27.14). Ako se rok promijeni, mijenja se na sva tri mjesta.
- Link „Prijava“ vodi na `{APP_URL}/login`.
- Kada se registracija otvori (`registration.mode = open`, 27.9), dugmad ostaju ista, samo se tekst mijenja u „Počnite besplatno“ i link vodi na `{APP_URL}/signup`. Tekst i link su jedna postavka sajta, ne ručna izmjena po stranici.
- Mjerenje izvora (P-05): dugmad dodaju `?source=site-{section}` (`site-nav`, `site-menu`, `site-hero`, `site-steps`, `site-pricing`, `site-end`; engleski, kao sve u URL-u). Forma danas taj parametar ne čuva; do odluke se samo broje klikovi (§17.3).

---

## 17. Tehnički zahtjevi

### 17.1 Izrada i hosting
- Statički sajt (HTML, CSS, malo JavaScript-a za meni, harmoniku i ljepljivu navigaciju). Bez CMS-a u prvoj verziji. Preporuka: Astro ili čist HTML u monorepu kao `apps/site`, da dijeli fontove i logo sa aplikacijom.
- Hosting na istom mjestu kao aplikacija (Railway, EU) ili statički CDN; domen sajta je korijenski domen, aplikacija na poddomenu (P-03).
- HTTPS obavezan, HSTS, ista bezbjednosna zaglavlja kao aplikacija (CSP bez spoljnih skripti).

### 17.2 Performanse i pristupačnost
- Lighthouse na telefonu: performanse ≥ 95, pristupačnost 100, SEO 100.
- Prvo iscrtavanje najvećeg elementa (LCP) < 1,5 s na 4G. Hero ilustracija je inline SVG, bez slika.
- WCAG 2.1 AA: sve dostupno tastaturom, vidljiv fokus, `lang="sr-Latn-BA"` na `<html>`, naslovi redom (jedan H1), alternativni tekst za SVG, harmonike sa `aria-expanded`, kontrast ≥ 4,5:1.
- Radi bez JavaScript-a (sadržaj vidljiv, harmonike otvorene ili `<details>`).

### 17.3 Mjerenje i kolačići
- Bez kolačića za praćenje i bez banera za kolačiće. Analitika bez kolačića i bez ličnih podataka (npr. Plausible ili samostalno hostovana, EU), samo: posjete, izvor posjete, klik na „Zatražite pristup“ po sekciji.
- Nema Google Analytics, Meta piksela ni spoljnih fontova. To je i poruka: sajt koji priča o privatnosti ne smije pratiti posjetioce.

### 17.4 SEO i dijeljenje
- `<title>`: „TABULA · AI asistent za knjigovodstvo SP-ova“
- `meta description`: „TABULA čita izvode i račune, vodi knjige, računa obaveze i šalje ih vašim SP-ovima. Vi pregledate i odobrite. Za knjigovodstvene biroe u Republici Srpskoj.“
- Open Graph slika 1200×630: tamna pozadina, logo, H1 iz heroja.
- Strukturirani podaci `SoftwareApplication` sa cijenom od 20 KM mjesečno po SP-u (tek kad se odluči P-02).

### 17.5 Jezik
- Samo srpski, latinica, ijekavica, u prvoj verziji. Sav tekst sajta u jednom fajlu sa porukama (kao `packages/messages`), da se kasnije doda ćirilica ili engleski bez diranja rasporeda.
- Lektura teksta prije objave, posebno ijekavica (mjesec, vrijeme, primjer, obavještenje, uvijek, bezbjednost, sedmica) i dosljednost rječnika (§0.1).

---

## 18. Registar tvrdnji

Sajt ne smije reći ništa što nije tačno na dan objave. Prije objave neko prolazi ovu tabelu red po red. Status je prema `STATUS.md` od 15.12.2026.

| # | Tvrdnja na sajtu | Izvor | Status danas | Smije na sajt? |
|---|---|---|---|---|
| T-01 | Do 95% posla kod malih, oko 90% kod velikih SP-ova | ponuda; metrika M-2 (01.6): ≥ 95% stavki bez čovjeka nakon trećeg mjeseca | Cilj, nije izmjereno | Da, uz „do“; zamijeniti izmjerenim brojem čim postoji |
| T-02 | 20 / 35 KM, popusti, 12 za 10, mjesec besplatno | ponuda | Odluka vlasnika proizvoda | Da, ako se cijene objavljuju javno (P-02) |
| T-03 | Email adresa biroa, provjereni pošiljaoci, raspoređivanje po SP-u | 25 | Stub: nema VorxOS prijema | Tek kad email uvoz radi u produkciji |
| T-04 | Čita izvode i skenirane račune | 09, 11 | Stub: lažni parser, nema VorxOS naloga | Tek kad VorxOS radi u produkciji |
| T-05 | Uparivanje, pravila, učenje, „100% ili pita“ | 12.1-12.5 | Izgrađeno; AI nikad pozvan na pravom API-ju | Da za pravila i učenje; AI dio tek nakon prvog pravog poziva |
| T-06 | AI dobija samo minimum, nikad JMBG | 12.4.6, AC-12.4.5 | Izgrađeno, pokriveno testom | Da |
| T-07 | AI (Anthropic) ne uči na podacima | 23.2; tehnička 05 | Uslov poslovnog API-ja | Da, uz provjeru važećih uslova Anthropic-a na dan objave |
| T-08 | Knjige za veće SP-ove i PDV | 26 | Needs check, otvorena pitanja Q-BK; nema PDF knjiga | Tek nakon potpisa knjigovođe na Q-BK; do tada „uskoro“ ili izostaviti |
| T-09 | Obrasci 1002 i 1007, XML | 10 | Needs check: XML nije provjeren sa Poreskom upravom | Da za PDF; XML tek nakon provjere |
| T-10 | Uplatnice | 10 | Bez QR koda | Da (bez pominjanja QR-a) |
| T-11 | „Pošalji svima“ emailom | 08 | Stub: nema pravog slanja emaila | Tek kad email (Resend) radi u produkciji |
| T-12 | Odvajanje biroa u bazi | 23.1; tehnička 03 | Izgrađeno (RLS) | Da |
| T-13 | JMBG šifrovan, maskiran, otkrivanje se bilježi | 23.1 | Provjeriti u kodu | Da, nakon provjere |
| T-14 | Dvostepena prijava, obavezna po izboru biroa | 23.1; tehnička 04.4 | Provjeriti da je izgrađeno | Da, nakon provjere |
| T-15 | Dnevnik promjena koji se ne može mijenjati | 23.3 | Izgrađeno (lanac heševa) | Da |
| T-16 | Serveri u EU | tehnička 00, Railway Amsterdam | Aplikacija i baza: da. Podizvođači (VorxOS, Resend, R2, Anthropic): neprovjereno | Da, samo „aplikacija i baza“, kako stoji u §9.1 |
| T-17 | Dnevne rezervne kopije | 23.5 | **Nije podešeno** (STATUS: backups/PITR nisu urađeni) | Ne, dok se ne podese i ne isproba povrat |
| T-18 | Virus provjera priloga iz emaila | 25.6 | Radi u VorxOS-u, nije izgrađeno kod nas | Tek sa T-03 |
| T-19 | Izvoz svih podataka | 19 | Provjeriti status izvoza | Da, nakon provjere |
| T-20 | Preduzetnik dobija svoju prijavu | 01.5, 05.2a | Needs check | Da |
| T-21 | Kurs CBBiH za devizne uplate | 23.5 | Provjeriti da je dnevni uvoz kursa izgrađen | Da, nakon provjere |
| T-22 | Javljamo se u roku od jednog radnog dana | 27.4, R-27.14 | Obećanje operatera; forma nije izgrađena | Da, kad je forma izgrađena i alarm operateru radi |
| T-23 | Integracija sa Poreskom upravom besplatno kad se stvore uslovi | ponuda | Obećanje | Da, tačno tim riječima |

**Pravilo za objavu:** sajt ide uživo tek kad je zahtjev za pristup (T-22) izgrađen. Tvrdnje sa „Ne“ ili „Tek kad…“ se do tada izostavljaju iz teksta ili se ne objavljuje sajt. Svaka sekcija ima postavku da se pojedinačna stavka sakrije bez izmjene rasporeda.

---

## 19. Otvorena pitanja

| ID | Pitanje | Prijedlog dok se ne odluči |
|---|---|---|
| P-01 | Da li sajt govori samo biroima, ili i preduzetnicima koji traže knjigovođu? | Samo biroima; preduzetnici imaju §13. |
| P-02 | Objavljuju li se cijene javno ili samo u ponudi? | Objaviti, kao u ponudi. Konkurenti ne objavljuju, a jasna cijena gradi povjerenje. |
| P-03 | Domen sajta i aplikacije | **Riješeno 15.12.2026:** sajt na `https://www.tabula.ba` (goli `tabula.ba` se preusmjerava na www, jer DNS registrara ne može usmjeriti goli domen na Railway), aplikacija, prijava i registracija na `https://app.tabula.ba` (`APP_URL`). Svi linkovi ka aplikaciji su apsolutni. |
| P-04 | Pravno lice, adresa i kontakt email u podnožju | Upisati prije objave; bez toga se sajt ne objavljuje (povjerenje). |
| P-05 | Da li forma za zahtjev čuva izvor (`?source=`)? | Ne u ovoj verziji (27 to ne predviđa); dodati kao malu izmjenu forme ako zatreba. |
| P-06 | Imenovati Anthropic na sajtu? | Da, u sekciji podataka i u pitanjima. Poznat dobavljač sa jasnim uslovima više umiruje od „naš AI“. |
| P-07 | Snimak ekrana ili kratak video aplikacije? | Ne u prvoj verziji: crteži ekrana u stilu sajta (§5, §7.3). Pravi snimci kad su ekrani konačni (STATUS: svi `/UI-partial`). |
| P-08 | „Knjigovođa“ na sajtu, „Računovođa“ u aplikaciji kao oznaka autora | Uskladiti na jednu riječ; prijedlog „Knjigovođa“ svuda. |
| P-09 | Reference i izjave prvih biroa | Dodati sekciju „Šta kažu knjigovođe“ poslije prvog probnog mjeseca, samo sa pravim imenima i dozvolom. |
| P-10 | Ćirilica | Ne u prvoj verziji; tekst je u fajlu poruka pa se dodaje bez izmjene rasporeda. |

---

## 20. Prihvatanje

- AC-S.1 Hero na desktopu (1440 px) ima tekst, boje, fontove, ilustraciju i brojke naslovne strane ponude; ilustracija je desno od teksta i animirana (§3.3), i sve, zajedno sa tri brojke, staje u prvi ekran visine 900 px.
- AC-S.2 Svako primarno dugme vodi na `{APP_URL}/request-access`; „Prijava“ na `{APP_URL}/login`.
- AC-S.3 Na 360 px širine sav tekst je čitljiv bez zumiranja, ilustracija je uspravna verzija, ništa ne izlazi van ekrana vodoravno.
- AC-S.4 Lighthouse (telefon): performanse ≥ 95, pristupačnost 100, SEO 100.
- AC-S.5 Sajt ne postavlja nijedan kolačić i ne učitava ništa sa tuđeg domena (provjera u mrežnom panelu).
- AC-S.6 Svaka tvrdnja na sajtu postoji u registru (§18) sa „Da“ na dan objave.
- AC-S.7 Sav tekst prošao lekturu: srpski, latinica, ijekavica, rječnik iz §0.1.
- AC-S.8 Sa `prefers-reduced-motion: reduce` nema animacije.
- AC-S.9 Sajt radi sa isključenim JavaScript-om: sav sadržaj je vidljiv i svi linkovi rade.
