# Synchronizace zařízení: UX revize celé cesty a návrh

Datum: 16. 11. 2026. Stav: návrh k rozhodnutí vlastníka. Nic z toho není postavené.

**Z čeho vycházím.** Spec fáze 5 (`../Moony-tauri-phase5/docs/specs/2026-11-16-device-sync-phase-5-removal-design.md`
včetně „As built“ 1–60), klientský návrh z 6. 11. (§11, §16, §20), ADR 0025–0027, 0029, 0030,
`DESIGN.md` synchronizačního serveru, UI na `main` (`4e4ac42e`): `src/components/settings/sync/`,
`src/mobile/pages/settings/SyncSection.tsx`, `src/mobile/components/sync/`,
`src/components/shell/SyncStatusSection.tsx`, texty `src/i18n/locales/cs/deviceSync.json` a `common.json`.

**Co jsem neověřoval.** Aplikaci jsem nespouštěl; soudím z kódu, textů a specifikace. UI fáze 5 (úkoly
17–22 plánu) ještě neexistuje, takže ho hodnotím podle §9 specifikace. Příčinu „0 profilů“ ve webové
administraci a zaseknutého „Synchronizuji“ jsem nehledal. Návrh záchranné sady v §3 je náčrt pro
bezpečnostní revizi, ne hotový protokol.

Značky u změn: **[texty]** jen znění · **[UI]** jiné UI, než říká §9 (úkoly 17–22 se teprve staví, takže
jde o změnu zadání, ne o předělávku) · **[kód navíc]** práce mimo dnešní plán · **[server]** změna
synchronizačního serveru.

---

## 1. Shrnutí

Pět doporučení, seřazených podle dopadu.

1. **Záchranná sada má být „papírové zařízení“ s vlastním klíčem, ne opis aktuálního klíče.** Pak
   přežije každé odebrání zařízení a dělá se znovu jen ve dvou případech: když ji ztratíte, nebo když
   byla uložená v zařízení, o které jste přišli. Stojí to malou změnu serveru a nový formát sady.
   Udělat to je potřeba **před zapnutím synchronizace pro lidi**: po vydání by změna formátu znamenala,
   že si sadu znovu ukládá každý. **[server] [kód navíc]** Podrobně §3.
2. **Jedno tlačítko „Odebrat zařízení“. O tom, jestli se mění klíč, rozhoduje aplikace, ne člověk.**
   Volba „Odebrat a vyměnit klíč / Jen odebrat ze seznamu“ (O1) žádá po laikovi kryptografické
   rozhodnutí a v obou větvích ho trestá: buď nová sada, nebo trvalá poznámka „zná klíč do příští
   výměny“. Slova „klíč synchronizace“ a „výměna klíče“ z rozhraní zmizí úplně. **[UI]**
3. **Seznam zařízení: tři stavy místo osmi a sám se uklízí.** Aktivní, „Zkontrolujte“ a složená
   skupina „Dřívější zařízení“. „Neověřené“, „Nepotvrzené“, „Nahrazeno“, „Odpojeno“, „Odebráno · zná
   klíč…“ jsou stavy implementace, ne věci, které člověk potřebuje rozlišovat. Vlastní aktivní zařízení
   nesmí nikdy vypadnout jen proto, že někdo nezaškrtl políčko (As built 29 a 34). **[UI] [kód navíc]**
4. **Záchranná sada jen pro nouzi. Druhý počítač se připojuje spárováním.** Dnes text říká „Tak se
   připojuje i druhý počítač“ a počítač nemá kam párovací kód zadat. Běžná cesta tak vede přes nouzový
   nástroj, učí lidi mít sadu po ruce a ve fázi 5 skončí zařízením ve stavu „Nepotvrzené“.
   **[kód navíc]**, backend `sync_pairing_scan` existuje.
5. **Každý stav říká tři věci: co se stalo, že jsou data v tomto zařízení v pořádku, a jedno
   tlačítko.** Žádné „Synchronizuji…“ bez konce, žádná chyba bez akce (`keyChangeUnverified` dnes
   žádnou nemá), tři různé chyby se stejným řešením jako jeden stav „Připojit znovu“. Odebrané zařízení
   se to musí dozvědět i mimo Nastavení a ostatní zařízení se dozvědí, když přibude nové.
   **[UI] [kód navíc]**

---

## 2. Mentální model

Jedna věta, kterou má člověk pochopit a na které stojí všechny texty:

> **K vašim datům se dostanou jen zařízení v tomto seznamu a ten, kdo má záchrannou sadu. Co ze seznamu
> odeberete, už nic nového neuvidí.**

Z ní plynou tři pojmy, které rozhraní smí používat, a nic dalšího:

| Pojem | Co znamená pro člověka | Přirovnání |
|---|---|---|
| **Seznam zařízení** | Kdo má přístup. Přidávám a odebírám. | Kdo má klíče od bytu |
| **Záchranná sada** | Jediná cesta zpět, když přijdu o všechna zařízení najednou. Jedna, na papíře. | Náhradní klíč u rodičů |
| **Synchronizační server** | Místo, kudy data putují. Nepřečte je. | Zamčená schránka |

Všechno ostatní je vodoinstalace a do textů nepatří: klíč synchronizace, výměna klíče, ověřené a
neověřené zařízení, potvrzení zařízení, podpis, epocha, token. Dnešní stav je opačný: fáze 5 přidává
do slovníku (§9.4) šest nových termínů, z toho pět popisuje mechanismus.

Důsledek pro záchrannou sadu: náhradní klíč od bytu nepřestane platit, když sousedovi vezmu jeho
klíč. Dnešní návrh tohle porušuje (§3) a právě proto na to vlastník narazil.

---

## 3. Záchranná sada: doporučení

### 3.1 Co dělá dnešní návrh a proč to bolí

Sada dnes obsahuje **aktuální klíč úložiště** (klientský návrh D24, spec §8). Každá výměna klíče ji
proto zneplatní: podle §8.3 ji aplikace pro připojení odmítne (`syncRecoveryKitRotated`) a po 30 dnech
neumí ani číst stará data. Z toho plyne řetěz věcí, které člověk vidí:

- po odebrání zařízení krok „Uložte si novou záchrannou sadu“ (§8.1), tedy tiskárna nebo správce hesel
  a pokyn „starou zničte“;
- karta „Klíč synchronizace se změnil. Uložte si novou záchrannou sadu“, dokud to neudělá (O5);
- oznámení na všech ostatních zařízeních „Stará záchranná sada už neotevře nová data“ (§7.3);
- řádek „Sada č. {n} · platí od {datum}“, aby šly sady od sebe rozeznat (§8.2);
- volba „Jen odebrat ze seznamu“ (O1), která existuje hlavně proto, aby se novou sadou nemuselo platit
  za každý vymazaný telefon, a s ní stav „Odebráno · zná klíč do příští výměny“ a pobídka „Vyměnit klíč“;
- samostatná akce „Vyměnit klíč synchronizace“ (O8).

Odpověď na otázku vlastníka je tedy dnes: **ano, nebo ne za cenu trvalé poznámky.** Vymazaný iPhone je
v seznamu „aktivní, ověřený“, takže doporučená karta je výměna klíče a s ní nová sada. Zvolí-li „Jen
odebrat ze seznamu“, zůstane mu řádek, který tvrdí, že vymazaný telefon „zná klíč“.

Horší než pracnost je **tiché propadnutí pojistky**. Sada leží v šuplíku nebo u rodičů. Člověk odebere
ukradený telefon, dialog se sadou zavře (O5 to dovoluje, správně), a papír v šuplíku od té chvíle
neplatí, aniž by se cokoli změnilo tam, kde leží. Když pak přijde o zbylá zařízení, je to úplná
ztráta synchronizovaných dat. Bezpečnostní předmět, který přestane platit kvůli nesouvisející akci,
je přesně ten druh návrhu, který laik nemá šanci uhlídat.

### 3.2 Varianty

| | Jak často se sada dělá znovu | Odebrané zařízení čte nová data? | Ukradená sada | Co stojí |
|---|---|---|---|---|
| **0. Dnešní spec** (sada = aktuální klíč) | Po každé výměně klíče | Ne (po výměně); ano při „jen ze seznamu“ | Odřízne ji jakákoli výměna klíče, i náhodná | Nic navíc |
| **A. Sada s vlastním klíčem, trvalý příjemce** (doporučuji) | Jen při ztrátě sady, nebo když byla uložená v odebíraném zařízení | Ne, vždy | Odřízne ji jen „Vytvořit novou sadu“; zato je její použití vidět | [server] malá, [kód navíc] střední |
| **B. Dnešní kryptografie, lidská otázka** (záloha) | Jen při ztrátě nebo krádeži zařízení | Ne u ztracených; u „mám ho u sebe“ by mohlo, do příští výměny | Jako 0 | [UI] |
| **C. Jako A, ale sada se dá kdykoli znovu zobrazit** | Nikdy | **Ano**: zařízení by znalo tajemství sady | — | Zamítám, ruší záruku |
| **D. A bez změny serveru** (pomocné úložiště, staré tokeny navždy) | — | — | — | Zamítám: buď to odebrané zařízení umí smazat, nebo to vrací přístup starému klíči |

### 3.3 Varianta A: jak funguje pro člověka

- Sadu si vytvoří při nastavení. Aplikace ji **ukáže jednou** a tajemství si neuloží.
- Odebrání telefonu, výměna počítače, znovupřipojení: sada platí dál. Žádný krok se sadou, žádná karta,
  žádné oznámení o sadě na ostatních zařízeních.
- V Nastavení → Synchronizace je řádek „Záchranná sada · vytvořena 3. 11. 2026 na zařízení MacBook“
  a dvě akce: **Ověřit sadu** (naskenuju nebo opíšu papír, aplikace řekne „platí“ nebo „neplatí“) a
  **Vytvořit novou…** (stará přestane platit).
- Znovu se dělá jen: (1) když ji ztratím nebo si nejsem jistý, kdo ji viděl; (2) když odebírám zařízení,
  ve kterém jsem ji měl uloženou jako soubor. To druhé si aplikace umí zapamatovat sama (ukládání jde
  přes Rust, který už dnes pozná i synchronizovanou složku) a krok s novou sadou nabídne jen tehdy.
- Když sadu někdo použije, **je to vidět**: zařízení připojené sadou se ohlásí na všech ostatních
  („Nebyli jste to vy?“) a server zaznamená i pouhé přečtení.

### 3.4 Varianta A: co potřebuje technicky (náčrt)

Sada přestane nést klíč úložiště a ponese **vlastní semínko** stejné délky (ID úložiště + 256 bitů,
tedy stejných 80 znaků a stejný QR). Ze semínka se odvodí tři věci: šifrovací pár, podpisový pár a
čtecí token sady.

- **V aplikaci** je sada další identita v důvěryhodném seznamu (`sync_trust`), vedle zařízení: má
  veřejné klíče, vytvořilo ji konkrétní zařízení (to ji podepsalo) a je vidět v potvrzení odebrání jako
  příjemce. Balík výměny klíče (`MNYK`) už dnes hledá příjemce zkusmým dešifrováním, takže sada je
  jen jeden záznam navíc. Mění se pouze balíkem výměny klíče, takže pořadí je dané epochou.
- **Zařízení připojené sadou** dostane certifikát podepsaný klíčem sady. Tím je připojení sadou
  ověřitelné stejně jako spárování, což dnes není (As built 29: certifikát typu 3 si umí vystavit každý,
  kdo zná klíč úložiště). **Odpadá stav „Nepotvrzené“, akce „Potvrdit zařízení“ a zaškrtávátka „Poslat
  nový klíč i tomuto zařízení — připojeno záchrannou sadou“.**
- **Na serveru [server]:** ke každému úložišti (a) otisk čtecího tokenu sady, který nevyprší po 30 dnech,
  (b) malý neprůhledný blob „obálka pro sadu“ = aktuální klíč a všechny starší, zapečetěné veřejným
  klíčem sady, (c) čas posledního přečtení obálky. Volání: obálka se nastaví při založení úložiště,
  vymění atomicky v `POST /v1/vaults/:id/token` (nové pole vedle `rekey`) a čte přes
  `GET /v1/vaults/:id/kit` tokenem sady. `GET /v1/vaults/:id` vrací čas posledního přečtení. Číslo
  protokolu v `GET /v1/server` se zvedne, aby stará verze serveru dostala „server potřebuje aktualizaci“.
  Server dál vidí jen šifrovaný text a otisky.
- **Vedlejší zisk:** zbytkové riziko §13 bod 10 (`syncRecoveryKitNeedsSnapshot`) zmizí, protože obálka
  nese i starší klíče a nezávisí na 30denních balících.
- **Úkol 12 plánu** (sada po výměně klíče, zatím nepostavený) se tím nahradí. Úkoly 1–10 zůstávají;
  jen logika `kit_unconfirmed` z As built 29 ztratí smysl.

### 3.5 Varianta A: co se zhorší a co zlepší

Zhorší se:

1. **Ukradenou nebo okopírovanou sadu neodřízne odebrání zařízení.** Odřízne ji jen „Vytvořit novou
   sadu“. Ve variantě 0 ji odřízne jakákoli výměna klíče, tedy i ta, kterou člověk udělal kvůli
   telefonu. Je to ale ochrana náhodou: o okopírované sadě člověk neví, takže na ni nespoléhá, a kdyby
   věděl, v obou variantách udělá jednu akci. Skutečný rozdíl je sada okopírovaná potají někým, kdo jen
   čte a nikdy se nepřipojí jako zařízení: ve variantě 0 se to zahojí při příští výměně klíče, ve
   variantě A nikdy samo.
2. **Tajemství sady se nikdy nemění**, dokud to člověk neudělá. Okno, ve kterém může uniknout, je delší.
3. **Sadu nejde znovu zobrazit** (dnes „Zobrazit Záchrannou sadu“). Je to podmínka celé varianty:
   kdyby zařízení tajemství sady znalo, odebrané zařízení by si přes sadu vzalo nový klíč a záruka by
   padla (varianta C). Náhradou je „Ověřit sadu“ a „Vytvořit novou“.
4. **Zloděj s odemčeným zařízením může sadu vyměnit za svou** dřív, než ho odeberu. Proto sada
   v potvrzení odebrání figuruje jménem („Záchranná sada z 3. 11. 2026, vytvořil MacBook“) a sada
   vytvořená odebíraným zařízením se při odebrání vždy nahrazuje.
5. Server drží o jeden dlouhodobý údaj víc a potřebuje aktualizaci.

Zlepší se:

1. Sada odpovídá mentálnímu modelu a přestane tiše propadat (§3.1).
2. **Použití sady je vidět**, což dnes není: token sady je jiný než token zařízení, takže server pozná
   i pouhé čtení a aplikace to ukáže („Záchranná sada byla použita 12. 11. 2026“). Ve variantě 0 je
   čtení sadou od čtení zařízením k nerozeznání.
3. Výměna klíče přestane člověka cokoli stát, takže se může dít **při každém odebrání**. Záruka
   „odebrané zařízení nepřečte nic nového“ pak platí vždy, ne jen když člověk vybere správnou kartu.
4. Z rozhraní zmizí: krok se sadou po odebrání, karta `kitOutdated` (zůstane jen pro „sadu jste si
   neuložili“), věta o sadě v oznámení na ostatních zařízeních, „Sada č. n“, volba „jen ze seznamu“,
   stav „zná klíč do příští výměny“, akce „Vyměnit klíč synchronizace“, stav „Nepotvrzené“ a
   „Potvrdit zařízení“.

### 3.6 Verdikt

**Variantu A, se sadou zobrazenou jednou.** Bezpečnostní cena (bod 1 výše) je skutečná, ale malá a
vyvážená tím, že použití sady je poprvé vidět. Cena dnešního návrhu je naproti tomu jistá: každý
uživatel ji zaplatí při každé výměně telefonu a část z nich skončí s neplatným papírem.

Načasování: synchronizace je za příznakem a všechna úložiště jsou vývojová (O3), takže teď změna
formátu sady nestojí nikoho nic. Navrhuji fázi 5 dostavět podle plánu s úpravami UI z §4 a §5 a
variantu A udělat jako fázi 5b **před** `feature::RELEASED = true`.

Pokud vlastník změnu serveru nechce, je záloha **varianta B**: kryptografie beze změny, ale místo dvou
karet jedna lidská otázka (§4.5) a připomínka nové sady na všech zařízeních, ne jen na tom, které
odebíralo.

Jedna věc mimo varianty: změna adresy serveru dnes také žádá novou sadu („Uložte si znovu Záchrannou
sadu: nově obsahuje novou adresu“, `server.dialogBody`). Není to nutné. Připojení sadou už pole pro
adresu má; stačí říct „Novou adresu si na sadu připište“. **[texty]**

---

## 4. Cesta krok za krokem

### 4.1 První nastavení

**Dnes.** Nastavení → Synchronizace → „Nastavit synchronizaci“. Dialog o třech krocích: připojovací
kód serveru, záchranná sada, název zařízení. Krok se sadou: heslo do Moony, pak QR, číslo
synchronizačního účtu, adresa serveru, 80znakový kód, tři rovnocenná tlačítka (Zkopírovat kód, Uložit
jako stránku…, Uložit jako text…), tři odstavce drobného textu a zaškrtávátko, které je zamčené, dokud
se sada neuloží.

**Problémy.**
- Krok se sadou je nejtěžší a je uprostřed. Tři tlačítka stejné váhy, žádné neříká „Vytisknout“, přitom
  texty radí papír.
- Třetí odstavec je `limits.lostDevice`: „…zatím nelze odříznout… kdo je má, může už teď číst“. První
  setkání se sadou končí větou, která straší. Fáze 5 ji má přepsat (§9.1), ale i nová verze mluví
  o „výměně klíče“.
- Zaškrtávátko „Uložil(a) jsem si…“ po tom, co aplikace sama viděla uložení, je rituál navíc.
- „Synchronizační účet“ a „Číslo účtu“ ve finanční aplikaci čte každý jako bankovní účet. Na vlastním
  serveru člověk číslo nikdy nepotřebuje zvlášť: je v připojovacím kódu a v QR sady.
- Výchozí název „Mac“ dá dvěma počítačům stejné jméno.
- Po „Zapnout synchronizaci“ přijde toast a karta stavu s „Synchronizuji…“. První nahrání trvá a nic
  neříká, co se děje. To je stav, ve kterém vlastník viděl zaseknutý počítač.
- Úvodní karta neříká to hlavní: čí data vyhrají. „Toto zařízení bude první“ je nápověda jen pro toho,
  kdo ví, že připojovaná zařízení svá data nahradí.
- Webová administrace mluví o „profilech“, aplikace o „synchronizovaných datech“. Člověk, který si po
  nastavení jde ověřit, že server něco má, hledá jiné slovo, než vidí.

**Návrh.**
- Sada zůstává povinná při nastavení (je to jediný okamžik, kdy má člověk motivaci), ale s jednou
  hlavní akcí **Vytisknout**, vedlejší „Uložit jako soubor…“ a textovým odkazem „Zkopírovat kód“.
  **[kód navíc]** pro tisk.
- Zaškrtávátko pryč. Po tisku, uložení nebo zkopírování se hlavní tlačítko změní na „Sadu mám,
  pokračovat“. **[UI]**
- Drobný text zkrátit na dvě věty: kde ji mít a čím není.
- „Číslo účtu“ z textů pro vlastní server vypustit; kde zůstane (ručně opisovaná sada), říkat „číslo
  synchronizace“. Mění-li se formát sady kvůli variantě A, vložit číslo přímo do kódu sady, ať se při
  obnově opisuje jedna věc, ne dvě. **[texty]**, případně **[kód navíc]**.
- Výchozí název z názvu počítače v systému („MacBook Air – Filip“). **[kód navíc]**, malé.
- Po zapnutí zůstane dialog otevřený na čtvrté obrazovce „Hotovo“: stav prvního nahrání a další krok
  „Přidat druhé zařízení“. Synchronizace s jedním zařízením není hotová synchronizace. **[UI]**
- Karta stavu ukáže potvrzení ze serveru („Na serveru uloženo 16. 11. 10:32“), ať se člověk nemusí
  dívat do administrace. **[kód navíc]**, malé. V administraci sjednotit slovo. **[server]**, jen texty.

**Texty.**

| Místo | Návrh |
|---|---|
| Úvodní karta, první volba | **Začít na tomto zařízení** · „Data z tohoto zařízení dostanou i ostatní. Potřebujete připojovací kód ze svého synchronizačního serveru.“ |
| Úvodní karta, druhá volba | **Připojit k synchronizaci, kterou už mám** · „Data tohoto zařízení se nahradí synchronizovanými. Zálohu uložíme.“ |
| Krok 2, nadpis a úvod | **Záchranná sada** · „Kdybyste přišli o všechna zařízení najednou, vrátí vám data jen tato sada. Vytiskněte ji a uložte mimo tento počítač, třeba k dokladům nebo do správce hesel.“ |
| Krok 2, tlačítka | „Vytisknout“ · „Uložit jako soubor…“ · „Zkopírovat kód“ |
| Krok 2, pod tlačítky (varianta A) | „Sadu ukážeme jen teď. Když ji ztratíte, vytvoříte si v Nastavení novou.“ |
| Krok 2, odlišení | „Není to obnovovací klíč tohoto zařízení. Ten jen obnoví zapomenuté heslo.“ |
| Krok 2, pokračování | „Sadu mám, pokračovat“ |
| Obrazovka Hotovo | **Synchronizace je zapnutá** · „Nahrávám první kopii dat. Můžete pracovat dál.“ · tlačítko „Přidat druhé zařízení“ · „Později“ |

### 4.2 Přidání zařízení

**Dnes.** Na zařízení se synchronizací: „Přidat zařízení“ → heslo → QR, pod ním dlouhý párovací kód
a „Kód platí 10 minut“. Telefon naskenuje, ukáže šest číslic, ty se opíšou na počítači (tři pokusy),
„Odesláno. Dokončete to na druhém zařízení.“ Na připojovaném zařízení: název, heslo, upozornění, co se
nahradí, „Připojit a nahradit“. Připojovaný počítač má dvě volby: „Mám u sebe telefon se
synchronizací“ a „Mám Záchrannou sadu synchronizace… Tak se připojuje i druhý počítač.“ Telefon má
navíc „Zadat kód ručně“.

**Problémy.**
- **Druhý počítač se připojuje záchrannou sadou.** Počítač umí párovací kód jen ukázat, ne přijmout
  (`AddDeviceDialog`, `PairingJoinFlow`; `pairing.scan` volá jen telefon). Sada tak musí být po ruce,
  nejspíš v souboru v počítači, a ve fázi 5 vznikne zařízení „Nepotvrzené“, které při příští výměně
  klíče vypadne, pokud ho někdo nepotvrdí. Totéž telefon → nový telefon, když není po ruce počítač se
  synchronizací; a to je nejčastější výměna zařízení vůbec.
- **Pět kódů a heslo:** připojovací kód (server), párovací kód (QR i text), šest číslic, kód záchranné
  sady, obnovovací klíč, heslo do Moony. Soubor `codes.*` existuje jen proto, že si je lidé pletou.
- Po úspěchu se dialog na držiteli nezavře a neřekne „připojeno“; člověk se dívá do seznamu, jestli se
  zařízení objeví. Vlastník přesně tohle zažil (zpoždění je opravené, potvrzení chybí).
- Ostatní zařízení se o novém nedozvědí. Přitom „přibylo zařízení“ je jediná zpráva, podle které
  člověk pozná cizí připojení.
- Kdo má data na obou zařízeních, zjistí až u „Připojit a nahradit“, že se neslučují.

**Návrh.**
- Počítač dostane pole „Vložit kód z druhého zařízení“. Volby připojení seřadit podle toho, co člověk
  má, a sadu dát poslední s jasným štítkem nouze. **[kód navíc]**, hlavně UI.
- Připojovaný telefon umí kód i ukázat, aby šel přenos telefon → telefon bez sady. Role v protokolu
  určuje stav synchronizace, ne typ zařízení, takže je to omezení UI (ADR 0026). **[kód navíc]**
- Slovník kódů: v jedné obrazovce nikdy dva pojmenované kódy. QR je „kód pro spárování“, šest číslic
  jsou „ověřovací číslice“, „připojovací kód“ je jen při nastavení serveru. **[texty]**
- Dialog na držiteli po odeslání čeká na nový řádek a skončí větou „iPhone je připojený“. Rychlé
  dotazování po spárování už existuje. **[UI]**
- Na ostatních zařízeních jeden řádek ve „Stavu dat“ a v Nastavení: přibylo zařízení, kdo ho přidal.
  Pro připojení sadou plné upozornění s akcí. **[kód navíc]**, malé.
- Věta o neslučování hned na úvodní kartě (viz texty v §4.1).

**Texty.**

| Místo | Návrh |
|---|---|
| Volba připojení 1 | **Mám telefon se synchronizací** · „Naskenujete jím kód z této obrazovky.“ |
| Volba připojení 2 | **Mám jiný počítač se synchronizací** · „Na něm zvolte Přidat zařízení a kód vložte sem.“ |
| Volba připojení 3 | **Nemám u sebe žádné zařízení** · „Použijete záchrannou sadu.“ |
| Držitel, po úspěchu | „iPhone je připojený“ · tlačítko „Hotovo“ |
| Ostatní zařízení, spárování | „Přibylo zařízení iPad. Přidáno ze zařízení MacBook 16. 11. 2026.“ |
| Ostatní zařízení, sada | **Zařízení se připojilo záchrannou sadou** · „Windows PC se připojilo 16. 11. 2026. Pokud jste to nebyli vy, někdo má vaši sadu.“ · „To jsem já“ · „Odebrat a vytvořit novou sadu“ |

### 4.3 Záchranná sada v běžném provozu

**Dnes.** Řádek „Záchranná sada synchronizace“ s tlačítkem „Zobrazit Záchrannou sadu“ (heslo, 5 minut
na obrazovce). Fáze 5 přidá číslo sady, krok po každé výměně klíče a kartu, dokud se neuloží.

**Problémy.** Viz §3.1. K tomu: člověk nemá jak zjistit, jestli papír v šuplíku ještě platí, aniž by
si zobrazil novou sadu a porovnával 80 znaků. V textech se střídá „Záchranná sada“ a „záchranná sada“;
dva podobně znějící předměty („Záchranná sada synchronizace“, „Obnovovací klíč“) se liší jen větou
drobným písmem.

**Návrh (varianta A).**
- Řádek říká, která sada platí, a nabízí **Ověřit sadu** a **Vytvořit novou…**. Ověření nic neukazuje,
  jen porovná papír s tím, co aplikace zná. **[kód navíc]**, malé.
- Na papíře místo „Sada č. n“ datum a zařízení, stejné jako v Nastavení. Člověk porovná dvě data, ne
  dva kódy. **[texty]**
- V textech malé písmeno a všude „záchranná sada“; „synchronizace“ v názvu jen na papíře a v kartě „Co
  si uschovat“. **[texty]**

**Návrh (varianta B, když A neprojde).** Krok s novou sadou jen po odebrání ztraceného zařízení, s jednou
větou proč. Připomínka na všech zařízeních a ve „Stavu dat“, ne jen na odebírajícím (dnes O5): člověk
může mít tiskárnu u jiného počítače. To chce synchronizovaný příznak „sada pro tuto epochu uložena“.
**[kód navíc]**

**Texty (varianta A).**

| Místo | Návrh |
|---|---|
| Řádek v Nastavení | **Záchranná sada** · „Vytvořena 3. 11. 2026 na zařízení MacBook. Platí, dokud si nevytvoříte novou.“ · „Ověřit sadu“ · „Vytvořit novou…“ |
| Ověření, výsledek | „Tato sada platí.“ / „Tato sada už neplatí. Platná je ta z 16. 11. 2026.“ |
| Dialog nové sady | **Vytvořit novou záchrannou sadu?** · „Stará sada přestane platit. Udělejte to, když jste ji ztratili nebo si nejste jistí, kdo ji viděl.“ · pole „Heslo do Moony“ · „Vytvořit novou sadu“ |
| Připomínka | „Nemáte uloženou záchrannou sadu.“ · „Vytvořit sadu“ |
| Záhlaví papíru | „Záchranná sada Moony · vytvořena 3. 11. 2026 · MacBook“ |
| Na papíře | „Kdo má tuto stránku, přečte vaše data. K obnově potřebujete i svůj synchronizační server: {adresa}.“ |

### 4.4 Seznam zařízení

**Dnes.** Karta „Zařízení · Zařízení, která se synchronizují s tímto účtem.“ Řádek: název, štítky „Toto
zařízení“, „Změny pozastaveny“, „Žádné změny z tohoto zařízení za N dní“; pod ním čtyři údaje na jednom
řádku (platforma · připojeno · poslední změna synchronizována · verze). Akce jen „Přejmenovat“ u
vlastního. Pod seznamem rozbalovací „Ztratili jste zařízení nebo Záchrannou sadu?“ s textem, že to
zatím nejde. Fáze 5 (§9.1) přidá osm typů řádků a pátý údaj (jak se zařízení připojilo).

**Problémy.**
- Popis karty mluví o účtu, ne o přístupu. Seznam je přitom jediné místo, kde člověk vidí, kdo má
  jeho data.
- Osm typů řádků podle §9.1: toto zařízení; aktivní ověřené; „Nepotvrzené“; „Neověřené“; „Nahrazeno“;
  „Odpojeno“; „Odebráno · zná klíč do příští výměny“; „Odebráno“. Laik nerozliší „neověřené“ od
  „nepotvrzeného“ a ani nemá proč.
- „Nahrazeno“ je artefakt: telefon, který se znovu připojil, je v seznamu dvakrát.
- „Odpojeno“ žádá ruční „Odebrat ze seznamu“ u zařízení, které se odpojilo samo a podepsaně.
- „Neověřené“ a „Nepotvrzené“ končí tím, že zařízení při příští výměně klíče vypadne. Text to říká
  („Nový klíč nedostane“), ale kdo neví, co je klíč, neví, že mu přestane fungovat telefon.

**Návrh.** Tři stavy, podrobnosti na vyžádání, úklid bez člověka. **[UI]**

| Dnes podle §9.1 | Návrh |
|---|---|
| Toto zařízení; aktivní ověřené | **Aktivní**, bez štítku. Řádek: název · „aktivní dnes 10:32“. Jak a kdy se připojilo a verze jsou v podrobnostech (počítač rozbalení řádku, telefon list zařízení). |
| „Žádné změny … za N dní“ | Štítek „Neaktivní 31 dní“ a nápověda „Už ho nepoužíváte? Odeberte ho.“ |
| „Nepotvrzené“ | Ve variantě A nevzniká. Jinak **Zkontrolujte** s otázkou „Je to vaše zařízení?“ a akcemi „Ano, je moje“ · „Odebrat“. |
| „Neověřené“ | **Zkontrolujte** s větou, co se stane, a jednou akcí. |
| „Nahrazeno“ bez změn po nástupci | Nezobrazovat. Nástupce má v podrobnostech „Znovu připojeno 12. 11. 2026“. |
| „Nahrazeno“, ale píše dál (O11) | Je to druhé živé zařízení: řádek „iPhone (kopie)“, stav Zkontrolujte. |
| „Odpojeno“; obě „Odebráno“ | Složená skupina **Dřívější zařízení (n)**: název · „odpojeno 12. 11.“ / „odebráno 16. 11. zařízením MacBook“. Bez akcí. Po 30 dnech řádek zmizí. |

Rozbalovací „Ztratili jste zařízení…“ nahradit jednou větou pod seznamem.

**Texty.**

| Místo | Návrh |
|---|---|
| Popis karty | „Tato zařízení mají přístup k vašim datům.“ |
| Pod seznamem | „Ztracené, prodané nebo vymazané zařízení odeberte. Nic nového už neuvidí.“ |
| Podrobnosti | „První zařízení“ · „Přidáno 3. 11. 2026 ze zařízení MacBook“ · „Připojeno záchrannou sadou 5. 11. 2026“ · „Moony 1.3.0“ |
| Zkontrolujte (neověřené) | „Tohle zařízení se nepodařilo ověřit. Až příště někoho odeberete, přestane se synchronizovat. Připojte ho znovu: na něm vypněte synchronizaci a zvolte Připojit.“ |
| Skupina | „Dřívější zařízení (2)“ |

### 4.5 Odebrání zařízení

**Dnes podle §9.2.** Krok 1: dvě karty, „Odebrat a vyměnit klíč“ (Doporučeno) a „Jen odebrat ze
seznamu“. Krok 2: „Nový klíč dostanou“, „Nový klíč nedostanou“ s důvody, zaškrtávátka „Odebrat také“ u
zařízení přidaných odebíraným, zaškrtávátka „Poslat nový klíč i tomuto zařízení — připojeno záchrannou
sadou“ a „…spárováno zařízením {name}, které už není v synchronizaci“ (obě nezaškrtnutá), heslo. Krok 3:
„Připravuji nový klíč“ → „Ukládám ho na synchronizační server“. Krok 4: nová sada.

**Problémy.**
- Krok 1 je kryptografická otázka. Tři lidské situace (ztratil jsem ho; vymazal nebo prodal jsem ho;
  mám ho v ruce) se do dvou karet nepromítají: u vymazaného telefonu je „doporučená“ karta ta dražší a
  levnější karta nechá poznámku, že vymazaný telefon „zná klíč“.
- Krok 2 je seznam příjemců klíče. Bezpečnostně je správně, že ho člověk vidí (podstrčené zařízení),
  ale čte se jako technický výpis a míchá čtyři druhy řádků.
- **Past:** zaškrtávátka z As built 29 a 34 jsou ve výchozím stavu prázdná a „zařízení, které
  nezaškrtnete, nový klíč nedostane a bude se muset připojit znovu“. Typický případ podle As built 34:
  nový telefon spárovaný ze starého, starý pak vyřazen. Při příštím odebrání čehokoli vypadne **vlastní
  aktivní telefon**, pokud si člověk v hustém dialogu nevšimne políčka. To je nejhorší místo celého
  návrhu fáze 5.
- U ztraceného zařízení chybí to, co člověka zajímá nejvíc: co je s daty, která v něm už jsou.

**Návrh (varianta A).** Jedna obrazovka, jedna akce, stejná pro všechny tři situace. **[UI]**
- Aplikace volí režim sama: aktivní zařízení vždy s výměnou klíče, dřívější zařízení není co odebírat.
  Režim `listOnly` zůstane v Rustu pro úklid, v UI ne.
- Seznam příjemců je formulovaný jako „kdo zůstává“. Výjimky jsou vidět jen tehdy, když existují.
- Krok se sadou jen když byla sada uložená v odebíraném zařízení nebo ji vytvořilo.
- Žádné vlastní aktivní zařízení nevypadne mlčky. Buď se zařízení potvrzují automaticky, dokud je
  jejich ručitel důvěryhodný (každé zařízení může podepsat záznam `confirmed` z As built 33 bez
  člověka; ke kontrole bezpečnostní revizí), nebo je políčko ve výchozím stavu zaškrtnuté a řádek je
  mezi těmi, kdo zůstávají. **[kód navíc]**
- Zařízení, které mám v ruce: v dialogu jedna věta, že jednodušší je na něm synchronizaci vypnout.

**Návrh (varianta B).** Místo dvou karet jedna otázka „Máte zařízení pořád u sebe, nebo jste ho
vymazali?“. „Ano“: odebere se bez výměny klíče, sada platí, žádná poznámka o klíči; výměna se sveze
s příští nutnou. „Ne, ztratilo se nebo mi ho ukradli“: výměna klíče a krok s novou sadou s větou proč.

**Texty (varianta A).**

| Místo | Návrh |
|---|---|
| Nadpis | **Odebrat zařízení iPhone?** |
| Tělo | „iPhone přestane dostávat nová data a nebude moct nic měnit. Co už v něm je, tam zůstane; chrání to heslo do Moony.“ |
| Kdo zůstává | „Synchronizovat dál budou:“ MacBook (toto zařízení) · iPad |
| Zařízení přidaná odebíraným | „Tato zařízení jste přidali z iPhonu. Odeberte i ta, která nepoznáváte.“ ☐ iPad mini · přidáno 2. 11. 2026 |
| Mám ho v ruce | „Máte iPhone u sebe? Stačí na něm synchronizaci vypnout.“ |
| Pole a tlačítka | „Heslo do Moony“ · „Zrušit“ · „Odebrat zařízení“ |
| Průběh | „Odebírám iPhone…“ |
| Hotovo | toast „iPhone odebrán“ |
| Server nedostupný | „Server teď není dostupný. Odebrání se dokončí samo, jakmile bude.“ · v řádku „Odebírá se…“ |
| Krok se sadou, jen když je potřeba | **Vytvořte si novou záchrannou sadu** · „Záchrannou sadu jste měli uloženou v zařízení iPhone. Kdo ho má, mohl by ji použít, proto stará přestala platit.“ |
| Souběh (O12) | „iPhone mezitím odebralo zařízení iPad.“ / „Seznam zařízení se mezitím změnil. Zkontrolujte ho a potvrďte znovu.“ |

### 4.6 Odchod ze synchronizace

**Dnes.** Karta „Vypnutí a smazání“: „Vypnout synchronizaci na tomto zařízení“, „Smazat synchronizovaná
data“, „Synchronizovat toto zařízení znovu“. Smazání profilu má zaškrtávátko „Smazat i synchronizovaná
data ze serveru — pro všechna zařízení“. Fáze 5: vypnutí podepíše a odešle záznam o odchodu; ostatní
vidí „Odpojeno {datum}“ a nabídku „Odebrat ze seznamu“.

**Problémy.**
- Šest podobných akcí na různých místech: vypnout, odebrat, smazat synchronizovaná data, smazat profil,
  synchronizovat znovu, opravit. „Synchronizovat toto zařízení znovu“ je oprava, ne odchod, a do
  nebezpečné karty nepatří.
- Věta `turnOff.noCutOff` („Vypnutím synchronizace tady neodříznete žádné jiné zařízení ani Záchrannou
  sadu“) odpovídá na otázku, kterou si člověk při vypínání neklade, slovem, které nezná.
- Odinstalovaná aplikace nebo vymazaný telefon záznam o odchodu nepodepíše. Řádek zůstane aktivní
  navždy. To je případ vlastníka a fáze 5 ho řeší jen tlačítkem; nic na něj neupozorní.

**Návrh.**
- Odchod s podpisem: řádek se na ostatních zařízeních sám přesune do „Dřívějších zařízení“. Žádné
  „Odebrat ze seznamu“. **[UI]**
- Odchod bez podpisu: po 30 dnech bez aktivity štítek „Neaktivní“ a nápověda k odebrání (§4.4).
- „Synchronizovat toto zařízení znovu“ přesunout pod potíže se synchronizací. **[UI]**
- `noCutOff` nahradit větou o tom, co uvidí ostatní. **[texty]**

**Texty.**

| Místo | Návrh |
|---|---|
| Dialog vypnutí | **Vypnout synchronizaci na tomto zařízení?** · „Data tady zůstanou. Ostatní zařízení se synchronizují dál a uvidí, že se toto odpojilo. Když se později připojíte znovu, data tohoto zařízení se nahradí synchronizovanými.“ |
| Neodeslané změny | „3 změny odsud se ještě neodeslaly. Po vypnutí už se neodešlou.“ |
| Karta | **Vypnutí a smazání** · „Vypnout synchronizaci tady“ · „Smazat synchronizovaná data na serveru“ |

### 4.7 Co vidí ostatní zařízení

**Dnes podle §7.3 a §7.5.** Upozornění „Klíč synchronizace byl vyměněn. Zařízení MacBook vyměnilo klíč
16. 11. 2026 a odebralo iPhone. Stará záchranná sada už neotevře nová data. Novou si můžete zobrazit
tady.“ Během převzetí „Přebírám nový klíč synchronizace…“. Když se převzetí nepovede: `keyNotGiven`
(akce „Vypnout synchronizaci“), `keyChangeUnverified` (bez akce), `unauthorized` po 30 dnech (akce
„Vypnout synchronizaci“).

**Problémy.**
- Nadpis popisuje mechanismus, událost je až ve druhé větě. Pro člověka se stalo „iPhone byl odebrán“.
- Tři chyby se liší příčinou, ne řešením. Řešení je vždy „vypnout a připojit znovu“, tedy dva ruční
  kroky, z nichž druhý text jen naznačuje.
- **`keyChangeUnverified` nemá žádnou akci.** Synchronizace stojí a člověk nemá co zmáčknout.
- „Přebírám nový klíč“ nikomu nic neříká.

**Návrh.**
- Upozornění je jedna informační věta o události, bez akce, zmizí po přečtení. Ve variantě A bez zmínky
  o sadě. **[texty]**
- Převzetí klíče se hlásí jako běžné „Synchronizuji…“. **[texty]**
- Tři chyby jsou jeden stav s jedním tlačítkem **Připojit znovu**, které vypne synchronizaci a otevře
  volbu připojení. U neověřené změny text navíc jmenuje zařízení, které ji provedlo. **[UI]**,
  **[kód navíc]** malé: spojení dvou existujících toků.

**Texty.**

| Místo | Návrh |
|---|---|
| Upozornění | „Zařízení MacBook odebralo iPhone (16. 11. 2026).“ |
| Stav k připojení | **Toto zařízení je potřeba připojit znovu** · „Bylo dlouho bez spojení, nebo se mezitím změnilo, kdo má k datům přístup. Data v tomto zařízení jsou v pořádku, jen se nesynchronizují.“ · „Připojit znovu“ |
| Dovětek u neověřené změny | „Změnu provedlo zařízení Windows PC, které toto zařízení nezná.“ |
| Před nahrazením dat | „Změny, které odsud neodešly, zůstanou v záloze.“ |

### 4.8 Co vidí odebrané zařízení

**Dnes podle §7.4.** Synchronizace se sama vypne, data zůstanou. V Nastavení → Synchronizace místo
úvodní karty: „Toto zařízení bylo odebráno ze synchronizace. Odebralo ho zařízení MacBook 16. 11. 2026.
Data v tomto zařízení zůstala, synchronizace je tu vypnutá. 3 změny z tohoto zařízení se do
synchronizace nedostaly; zůstávají jen tady.“ · „Rozumím“ · „Připojit znovu“.

**Hodnocení.** Text je dobrý: říká kdo, kdy, co je s daty a co s neodeslanými změnami. Chybí jen to,
že se k němu člověk nedostane. Po vypnutí zmizí z horní lišty ukazatel synchronizace (`syncState`
vrací `null`), takže se nestane nic viditelného; člověk dál zadává data do zařízení, které už nikam
nic neposílá.

**Návrh.** Stejný text, ale jednou i při odemknutí aplikace (dialog na počítači, list na telefonu) a
jako řádek ve „Stavu dat“, dokud ho člověk nepotvrdí. `removedNotice` je podle §11.4 čitelné i
s vypnutou synchronizací, takže jde jen o místo zobrazení. **[UI]**

**Texty.** Beze změny, jen druhá věta kratší: „Vaše data tady zůstala, jen se už nesynchronizují.“

### 4.9 Stav a chyby

**Dnes.** V horní liště „Stav dat“ se sekcí Synchronizace. Sedm stavů (Synchronizováno, Synchronizuji…,
Změna je zadržena, Synchronizace pozastavena, Chyba synchronizace, Server mimo dosah, Nesynchronizováno
N dní) a kolem dvaceti textů potíží. Fáze 5 přidá „Dokončuje se výměna klíče…“ a dva řádky do
vyskakovacího okna.

**Problémy.**
- „Synchronizuji…“ nemá časový strop ani vysvětlení. To je druhá věc, kterou vlastník zažil.
- Slovník potíží je inženýrský: „zadržena“, „sledování změn je poškozené“, „neprošly ověřením“,
  „změnám chybí dřívější kroky“. `serverWentBack` má šest vět.
- Většina textů neříká to jediné, co člověka uklidní a co je pravda vždy: **data v tomto zařízení jsou
  v pořádku** (anti-cíl klientského návrhu §2).

**Návrh.**
- Pravidlo: žádný stav nesmí běžet déle než minutu bez věty, co se děje. První nahrání a velké stahování
  mají vlastní text; jinak po minutě „Trvá to déle než obvykle“ a „Zkusit znovu“. **[kód navíc]**, pokud
  má stav nést krok; samotný časový strop je **[UI]**.
- Každá potíž má tři části: co se stalo (jedna věta), „Data v tomto zařízení jsou v pořádku“, jedna
  akce. Kde akce není, říct, že Moony zkouší dál a člověk nemusí nic.
- Nové stavy fáze 5 mluví o události, ne o klíči.

**Texty.** Jen ty, kterých se týká fáze 5, a tři nejhorší dnešní:

| Dnes | Návrh |
|---|---|
| „Dokončuje se výměna klíče…“ | „Dokončuji odebrání zařízení…“ |
| „Přebírám nový klíč synchronizace…“ | „Synchronizuji…“ |
| „Synchronizuji…“ déle než minutu | „Synchronizace trvá déle než obvykle.“ · „Zkusit znovu“ |
| První synchronizace | „Nahrávám první kopii dat. Můžete pracovat dál.“ |
| „Změna je zadržena“ | „Čeká se na změnu z jiného zařízení“ |
| `captureBroken` | „Synchronizace se na tomto zařízení porouchala. Data jsou v pořádku.“ · „Opravit“ |
| `invalidChain` | „Změny z jiného zařízení se nepodařilo ověřit, proto je Moony nepoužila. Data v tomto zařízení jsou v pořádku.“ |

### 4.10 Obnova, když je všechno pryč

**Dnes.** Nová instalace → průvodce → krok Připojení → záchranná sada: kód (telefon naskenuje QR,
počítač opisuje 80 znaků), u opisovaného kódu číslo účtu a adresa serveru, vlastní nové heslo,
připojení. Podle fáze 5 je zařízení „Připojeno záchrannou sadou“.

**Problémy.**
- Se starou sadou po výměně klíče končí cesta větou „Tato záchranná sada je starší… Použijte novější
  sadu nebo zařízení připojte spárováním“. Kdo přišel o všechno a má jen ten starý papír, přišel o data.
  Tohle je důvod pro variantu A.
- Počítač neumí QR, takže obnova na něm znamená opsat 80 znaků, 16 číslic a adresu.
- Po obnově jsou v seznamu dál stará zařízení. Pokud byla ukradena, mají přístup, dokud je člověk
  neodebere. Nic ho k tomu nevede.
- Vlastní server doma je ve stejném bytě jako zařízení. Požár nebo vloupání vezme obojí a sada bez
  serveru nic nevrátí. Řádek `protection.line` („Vaše data chrání synchronizace: kopie je na
  synchronizačním serveru“) tu slibuje víc, než platí.

**Návrh.**
- Varianta A: stará sada přestane existovat jako běžný případ. Zbývá sada nahrazená úmyslně; server si
  může pamatovat datum nahrazení, aby text byl konkrétní. **[server]**, drobné.
- Ve volbě připojení poradit pořadí: nejdřív telefon (naskenuje QR), počítač pak z telefonu. **[texty]**
- Po připojení sadou karta s jedním úkolem: odebrat zařízení, o která jste přišli, jedním tlačítkem pro
  všechna. **[kód navíc]**, malé.
- U vlastního serveru jedna poctivá věta v kartě stavu a na papíře sady. **[texty]**

**Texty.**

| Místo | Návrh |
|---|---|
| Volba sady, nápověda | „Nejsnáz to jde telefonem: naskenuje kód ze sady. Počítač pak připojíte z telefonu.“ |
| Nahrazená sada | „Tato sada už neplatí. 16. 11. 2026 jste si vytvořili novou; použijte tu.“ |
| Neznámá sada | „K této sadě server žádná data nemá. Zkontrolujte kód a adresu serveru.“ |
| Karta po obnově | **Data jsou zpět** · „V seznamu zůstala vaše dřívější zařízení: MacBook, iPhone. Pokud jste o ně přišli, odeberte je, ať nic nového neuvidí.“ · „Odebrat obě“ · „Mám je“ |
| Vlastní server | „Kopie je na vašem serveru. Pokud je ve stejném bytě jako vaše zařízení, zálohujte ho i jinam.“ |

### 4.11 Co škrtnout, co zautomatizovat, jaké výchozí volby změnit

**Škrtnout z rozhraní**
- volbu „Odebrat a vyměnit klíč / Jen odebrat ze seznamu“ (O1);
- akci „Vyměnit klíč synchronizace“ (O8) jako samostatnou věc;
- stavy „Nepotvrzené“, „Neověřené“, „Nahrazeno“, „Odpojeno“, „zná klíč do příští výměny“ jako pojmenované štítky;
- akci „Potvrdit zařízení“ a zaškrtávátka „Poslat nový klíč i tomuto zařízení“;
- „Sada č. n“, zaškrtávátko „Uložil(a) jsem si…“, větu `noCutOff`;
- poznámku O3 u každého řádku: úložiště před fází 5 jsou jen vývojová, stačí jedna věta v kartě;
- slova: klíč synchronizace, výměna klíče, odříznout, zadržena, sledování změn, synchronizační účet, číslo účtu.

**Zautomatizovat**
- úklid odpojených, nahrazených a odebraných řádků;
- potvrzování zařízení, dokud je jejich ručitel důvěryhodný;
- rozhodnutí, jestli odebrání potřebuje novou sadu;
- výchozí název zařízení ze systému;
- „Připojit znovu“ jako jeden krok místo „vypněte a pak připojte“;
- potvrzení „iPhone je připojený“ na držiteli.

**Výchozí volby**
- odebrání aktivního zařízení vždy s výměnou klíče (varianta A);
- políčko pro zařízení s odešlým ručitelem zaškrtnuté, ne prázdné, dokud není automatické potvrzování;
- záchranná sada jako poslední možnost připojení, ne druhá ze dvou;
- hlavní akce u sady „Vytisknout“.

---

## 5. Co změnit ve specifikaci fáze 5

Klíč je číslo rozhodnutí nebo oddílu specifikace. „A“ znamená, že změna platí jen s variantou A z §3.

| Kde | Změna | Druh |
|---|---|---|
| **O1**, §9.2 krok 1 | Žádné dvě karty. Režim volí aplikace: aktivní zařízení s výměnou klíče, dřívější bez. `listOnly` zůstává v Rustu, v UI není. Bez varianty A: jedna otázka „máte ho u sebe?“. | [UI] |
| **O5**, §8.1 | A: krok s novou sadou jen tehdy, když sada byla uložená v odebíraném zařízení nebo ji vytvořilo. `kitOutdated` znamená „nemáte uloženou sadu“. Bez A: připomínka na všech zařízeních, potřebuje synchronizovaný příznak. | A: [kód navíc] [server] · jinak [kód navíc] |
| **O8**, §6.6 | Akce „Vyměnit klíč synchronizace“ v UI není. A: je to „Vytvořit novou záchrannou sadu“. Bez A: přejmenovat na „Zneplatnit starou sadu a vytvořit novou“. Pobídka „n odebraných zařízení zná klíč“ odpadá. | [UI] |
| **O10**, As built 29, 30, 33 | A: certifikát zařízení připojeného sadou podepisuje klíč sady, takže je ověřitelný. Stav `kit_unconfirmed`, „Potvrdit zařízení“ a políčko pro sadu odpadají. Bez A: štítek „Zkontrolujte“ s otázkou „Je to vaše zařízení?“. | A: [kód navíc] · jinak [UI] |
| As built 34 (`issuerGone`) | Vlastní aktivní zařízení nesmí vypadnout kvůli prázdnému políčku. Buď automatický záznam `confirmed`, dokud je ručitel důvěryhodný (k bezpečnostní revizi), nebo políčko ve výchozím stavu zaškrtnuté. | [kód navíc] nebo [UI] |
| **O11**, §9.1 | Nahrazený řádek bez změn se nezobrazuje. Nahrazený, který píše dál, je „{název} (kopie)“ ve stavu Zkontrolujte. | [UI] |
| **O3**, §5.5 | Jedna poznámka v kartě, žádné štítky u řádků. | [UI], méně práce |
| **O6**, §7.4 | Oznámení o odebrání i při odemknutí a ve „Stavu dat“, ne jen v Nastavení → Synchronizace. | [UI] |
| **O2**, §6.5 | Beze změny v chování. Na ostatních zařízeních se řádek přesune sám, bez „Odebrat ze seznamu“. | [UI] |
| **O9**, **O12** | Beze změny. | — |
| §7.3 | Upozornění mluví o události („MacBook odebral iPhone“), je bez akce. A: bez věty o sadě. | [texty] |
| §7.5 | `keyNotGiven`, `keyChangeUnverified` a `unauthorized` jako jeden stav „Připojit znovu“ s jedním tlačítkem. `keyChangeUnverified` musí mít akci. `keyRotated` se hlásí jako „Synchronizuji…“. | [UI] [kód navíc] malé |
| §8.2 | Místo „Sada č. n · platí od“ datum a zařízení, stejné v Nastavení. A: plus „Ověřit sadu“. | [texty] · A: [kód navíc] |
| §8.3 | A: nahrazuje se obálkou pro sadu na serveru; úkol 12 se přepíše. Bez A k ověření: krok 3 („snímek se otevře klíčem sady → sada je aktuální“) by krátce po výměně klíče, dokud je na serveru ještě starý snímek, označil starou sadu za platnou. Krok 3 má platit jen tehdy, když žádný balík k dispozici není. | A: [kód navíc] [server] · jinak [kód navíc] malé |
| §9.1 | Tři stavy místo osmi, podrobnosti na vyžádání, skupina „Dřívější zařízení“ se po 30 dnech čistí. Nový text popisu karty. | [UI] |
| §9.2 kroky 2–4 | Jedna obrazovka: co se stane, kdo zůstává, heslo. Průběh „Odebírám…“. | [UI] |
| §9.3 | `rotationPending` jako „Dokončuji odebrání zařízení…“. Časový strop pro „Synchronizuji…“. | [texty] [UI] |
| §9.4 | Ze slovníku pro uživatele vyřadit klíč synchronizace a výměna klíče. Přidat: odebrat zařízení, dřívější zařízení, připojit znovu, zkontrolujte. Do `docs/standards/i18n-glossary.md` zapsat i „záchranná sada“ malým písmenem. | [texty] |
| §11.3 | A: „Server beze změny“ přestane platit. Otisk tokenu sady, obálka pro sadu, čas posledního přečtení, vyšší číslo protokolu. | [server] |
| §13 bod 10 | A: zbytkové riziko mizí. | — |
| §13 bod 7 | Ověření „neověřeného“ řádku bez nového párování zůstává mimo; návrh ho obchází tím, že stav skoro nevzniká. | — |
| Nové, mimo spec | Počítač přijme párovací kód; telefon umí kód ukázat. Záchranná sada je poslední volba připojení. | [kód navíc] |
| Nové, mimo spec | Ostatní zařízení se dozvědí o novém zařízení; u připojení sadou s akcí. | [kód navíc] malé |
| Nové, mimo spec | Karta po obnově sadou: odebrat zařízení, o která jste přišli. | [kód navíc] malé |
| Nové, mimo spec | Nastavení: tisk sady, bez zaškrtávátka, obrazovka Hotovo s „Přidat druhé zařízení“, název zařízení ze systému. | [UI] [kód navíc] malé |
| Nové, mimo spec | Změna adresy serveru nežádá novou sadu. | [texty] |
| Nové, mimo spec | Administrace serveru: stejné slovo pro „profil“ jako v aplikaci. | [server], jen texty |

**Pořadí, které dává smysl.** (1) Hned, při stavbě úkolů 17–22: všechno označené [UI] a [texty] a past
z As built 34. (2) Fáze 5b před zapnutím příznaku: varianta A na serveru i v aplikaci. (3) Kdykoli potom:
párování počítač ↔ počítač a telefon ↔ telefon, oznámení o novém zařízení, karta po obnově.

---

## 6. Otevřené otázky pro vlastníka

1. **Změna serveru kvůli záchranné sadě: teď, nebo později?** Teď nestojí nikoho nic, po vydání si sadu
   znovu uloží každý uživatel. Souhlasíte s fází 5b před zapnutím příznaku, nebo má jít ven dnešní
   sada s variantou B?
2. **Smíříte se s tím, že sadu nepůjde znovu zobrazit?** Je to podmínka, aby přežila odebrání zařízení.
   Náhradou je „Ověřit sadu“ a „Vytvořit novou“.
3. **Výměna klíče při každém odebrání, bez volby „jen ze seznamu“?** Cena: zařízení, které je déle než
   30 dní bez spojení, se bude muset připojit znovu o něco častěji, a platí strop 32 výměn za 30 dní.
4. **Automatické potvrzování zařízení** (aby nový telefon spárovaný ze starého nevypadl po vyřazení
   starého): pustit k bezpečnostní revizi, nebo jen zaškrtnout políčko ve výchozím stavu?
5. **Párování počítač ↔ počítač vloženým kódem.** ADR 0026 držel vkládání párovacího kódu jako
   vývojářský nástroj, telefon ho po dnešním testu má i ve vydání. Platí to i pro počítač, aby sada
   přestala být běžnou cestou pro druhý počítač?
