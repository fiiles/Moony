# Mobilní Moony: audit lehkosti (2026-12-09)

Stav: local main `b74e8184` (dlaždice na Majetku a Financích z 8. 12.).

Otázka auditu: **působí telefon lehce a přívětivě, nezahlcuje, a dostane se člověk na pár tapů k
tomu, co hledá?** Podnětem byla záložka Finance.

## Metoda

- Telefonní rozložení (393 × 852 pt) nad ukázkovým profilem (Alex Meyer, EUR: 3 účty, 2 úvěry,
  5 pojistek), čeština, světlý vzhled. Prošel jsem čtyři záložky, 14 vnořených obrazovek a
  Nastavení.
- U každé obrazovky jsem změřil: délku v obrazovkách (výška obsahu ÷ viditelná výška 808 pt),
  počet viditelných textů, kolik z nich obsahuje číslo, a počet míst, na která jde klepnout
  (včetně čtyř záložek dole a ikon v hlavičce).
- Váš skutečný profil jsem neotevíral. Ze screenshotu beru jen skladbu (tři úvěry, tři pojistky,
  všechno jako dlaždice).

## Verdikt

Appka jako celek přeplněná není. Většina vnořených obrazovek je na jednu obrazovku a čte se dobře.
Těžké jsou tři kořeny záložek (Finance, Cashflow, Přehled) a detail účtu, a mají stejnou příčinu:
**kořen záložky dnes ukazuje všechno, co o oblasti ví, místo aby odpověděl na jednu otázku a
zbytek nechal o tap dál.**

Finance je z nich nejhorší, protože na jedné stránce dělá tři různé práce s různou frekvencí:
hotovost (denně), úvěry (měsíčně) a pojištění (jednou za rok). Všechny tři dostávají stejnou váhu
a nejvíc místa zabírá ta nejméně používaná.

Majetek po úpravě z 8. 12. je naopak vzor: jedno číslo, šest dlaždic, 1,35 obrazovky. Rozdíl je
v tom, že Majetek ukazuje **třídy** (vždy šest), kdežto Finance ukazuje **jednotlivé záznamy**
(kolik jich člověk má). Stejná dlaždice, která na Majetku pomohla, tady stránku nafukuje.

## Měření

| Obrazovka | Délka (obrazovek) | Textů | z toho čísel | Míst k tapnutí |
|---|---|---|---|---|
| **Finance** | **2,4** | **111** | **52** | 31 |
| **Cashflow** | **2,4** | 79 | 48 | **45** |
| **Přehled** (s kartou ukázky) | 2,3 | 89 | 37 | 23 |
| Majetek | 1,35 | 55 | 33 | 17 |
| Akcie a ETF | 1,3 | 59 | 32 | 21 |
| Krypto | 1,1 | 39 | 20 | 11 |
| Dluhopisy / Ostatní aktiva / Nemovitosti | 1,0 | 16–30 | 6–18 | 9–16 |
| Projekce | 1,2 | 41 | 27 | 10 |
| Výdajové plány | 1,0 | 23 | 10 | 17 |
| Rozpočty | 1,5 | 65 | 34 | 26 |
| Co vás čeká | 1,0 | 24 | 6 | 11 |
| Nastavení | 1,5 | 35 | 5 | 16 |
| **Detail účtu** | 11,9 (seznam plateb) | 400 | 168 | 223 |
| Detail úvěru | 2,0 | 77 | **53** | 8 |
| Detail pozice (akcie) | 1,7 | 69 | 31 | 13 |
| Detail pojistky | 1,5 | 33 | 12 | 4 |

Finance má dvakrát víc textů a o polovinu víc čísel než Majetek, přitom ukazuje méně peněz.

## Proč Finance působí přeplněně

**L1. Tři oblasti na jedné stránce, každá v plném detailu.** Hotovost s grafem, pak každý účet,
každý úvěr a každá pojistka jako samostatná dlaždice, a nakonec seznam plateb. V ukázce je to
10 dlaždic a 5 řádků. Pojištění (5 dlaždic) zabírá přes půl obrazovky, přitom jde o věc, na kterou
se člověk dívá jednou za rok.

**L2. Dlaždice nese pět údajů.** Ikona, název (až dva řádky), podřádek (banka / sazba /
pojišťovna), číslo, oddělovač, popisek a údaj. Deset dlaždic je 50 ze 111 textů stránky. Podřádky
na kořeni málokdy pomáhají: „ručně" u účtu je interní pojem, „3,10 %" pod názvem úvěru čte člověk
až v detailu.

**L3. Tytéž údaje dvakrát na jedné stránce.**
- Součet hotovosti stojí v hlavní kartě a hned pod ní znovu v hlavičce „Účty · celkem … · vč.
  kurzu", obojí v prvním výřezu.
- „Příští splátka / platba" je v dlaždici a pak znovu v „Nejbližší platby". V ukázce se takhle
  opakují čtyři z pěti řádků seznamu.
- Podtitul „3 účty · 2 úvěry · 5 pojistek" počítá to, co je vidět pod ním.

**L4. Tři tvary dlaždice vedle sebe.** Dlaždice s jednořádkovým názvem, vyšší s dvouřádkovým
(a zkrácenou pojišťovnou) a široká poslední při lichém počtu, která má údaj vpravo místo dole.
Na vašem screenshotu jsou všechny tři v jednom výřezu. Oko pokaždé hledá číslo jinde.

**L5. Karta hotovosti s grafem bere 43 % první obrazovky.** První účet začíná až za polovinou
výšky.
„Jak se vyvíjela hotovost za rok" přitom není důvod, proč člověk Finance otevírá; chce zůstatek
účtu nebo příští platbu.

**L6. Hlavička má čtyři ovladače** (zámek, `+`, `···`, ozubené kolo) a pod `···` jsou čtyři
nesouvisející věci: řazení účtů, filtr typu pojistky, zobrazení splacených / ukončených a dva
exporty CSV.

## Další nálezy

### Přehled

**L7. Přehled opakuje první obrazovku Majetku.** „Rozložení majetku" (prstenec + pět řádků
s procenty) je stejná informace jako pruh s legendou na Majetku, o jeden tap dál. Zabírá třetinu
obrazovky.

**L8. Tři dlaždice pod čistým jměním jsou tři čísla, která mají vlastní domov.** Celková aktiva
(hlavní číslo Majetku), Závazky (hlavička Úvěrů), Volné prostředky (hlavní číslo Financí). Jako
rozcestník dávají smysl, ale každá nese ještě třetí řádek se změnou, takže řada má devět údajů.

Šest bloků pod sebou (čisté jmění, dlaždice, Projekce, Co vás čeká, Rozložení, Poslední pohyby)
je na úvodní obrazovku hodně. „Co vás čeká" a „Poslední pohyby" jsou to, co se mění; ty bych držel
nahoře.

### Cashflow

**L9. Kategorie začínají až na druhé obrazovce.** Před nimi je období, úspora, dvě dlaždice,
dvanáctiměsíční graf a karta Výdajových plánů. Otázka záložky je „kam jdou peníze", a odpověď
(kategorie) je schovaná pod grafem.

**L10. Karta „Výdajové plány 2026" opakuje sousední záložku.** Přepínač Přehled | Výdajové plány
je nahoře na téže obrazovce a vede na stránku se stejným číslem a stejnou větou.

**L11. Řádek kategorie nese pět údajů:** název, částka, „32 % výdajů · 4 transakce", pruh
a „Zbývá 168 € z 420 €". Podíl a počet transakcí patří do detailu kategorie.

**L12. Pět vysvětlujících poznámek na jedné stránce:** „Období ještě neskončilo…", „Limity
vyhodnocené za…", „Nezařazené příchozí platby se počítají…", „Nepočítá se do příjmů ani výdajů",
„Celkový pohyb peněz…". Každá je pravdivá, dohromady stránka působí jako výkaz s poznámkami pod
čarou. Nad seznamem je navíc filtr se třemi volbami a řazení; 45 míst k tapnutí je nejvíc v appce.

### Detail účtu

**L13. První platba je až na druhé obrazovce.** Před seznamem je graf zůstatku, dvě tlačítka, dvě
dlaždice a graf Toky. Kdo otevře účet, většinou chce poslední platby.

### Ostatní detaily

**L14. Detail úvěru má 53 čísel a všechno rozbalené:** čtyři dlaždice, tři scénáře po konci
fixace, splátkový kalendář, události. Na Projekci jste chtěl řádky sbalené; tady by pomohlo totéž.

**L15. Detail pozice má šest dlaždic,** první („Hodnota") opakuje hlavní číslo nad ní.

**L16. Rozpočty ukazují u každé kategorie i „Dřívější limit" s obdobím.** Historie limitu je věc
pro úpravu, ne pro přehled.

**L17. Detail pojistky** uvádí pojišťovnu a typ v podtitulu i v tabulce pod ním (drobnost).

### Cesty

**L18. Nabídka dlaždice je jen pod dlouhým stiskem** (Změnit zůstatek, Import, Přidat transakci).
Nic na dlaždici to nenaznačuje.

**L19. `+` na Financích nabízí jen založení účtu, úvěru a pojistky,** tedy věci, které člověk
dělá párkrát za život profilu. Nejčastější přidání (transakce) tam není.

| Úkol (od otevření appky) | Dnes | Hodnocení |
|---|---|---|
| Čisté jmění | 0 tapů | v pořádku |
| Zůstatek účtu | 1 tap | v pořádku (do čtyř účtů bez posunu) |
| Kolik jsem tento měsíc utratil | 1 tap | v pořádku |
| Kdy vypovědět pojistku | 0 tapů + krátký posun | v pořádku |
| Jak si vede konkrétní akcie | 3 tapy | v pořádku |
| Příští splátka úvěru | 1 tap + posun o obrazovku | údaj je na stránce dvakrát, oba pod ohybem |
| Kolik zbývá v rozpočtu kategorie | 1 tap + posun o obrazovku | L9 |
| Poslední platby na účtu | 2 tapy + posun o 1,3 obrazovky | L13 |
| Přidat transakci | 3 tapy (Finance → účet → Přidat) | L19, šlo by na 2 |

Hloubka navigace je v pořádku: všechno je do tří tapů. Problém není počet tapů, ale posouvání
mezi nimi.

## Co funguje a neměnil bych

- **Majetek:** jedno číslo, šest dlaždic, nic dvakrát.
- **Akcie a ETF, Krypto:** hlavní číslo, tři fakta v jedné řadě, seznam pozic s jedním číslem
  a jednou změnou.
- **Výdajové plány, Co vás čeká, Nemovitosti, Dluhopisy:** jedna obrazovka, jedna otázka.
- **Nastavení:** řádek = název + současná hodnota.
- **Horní část Cashflow:** období, jedno velké číslo, dvě dlaždice.
- Jednotný vzor „velké číslo + změna" napříč appkou.

## Navržená pravidla lehkosti

Pokud je přijmete, patří do `docs/design-system/README.md` §13.

1. **Kořen záložky odpovídá na jednu otázku** a při běžném profilu se vejde do 1,5 obrazovky.
2. **Každý údaj je na obrazovce jednou.** Součet stojí buď v hlavní kartě, nebo v hlavičce sekce.
3. **Položka seznamu na kořeni = název + jedno číslo.** Druhý údaj jen jako výjimka, která chce
   pozornost (po termínu, nad limitem).
4. **Graf s přepínačem období jen tam, kde je vývoj tou otázkou** (Přehled, Majetek, třídy
   majetku, detaily). Jinde číslo a řádek se změnou.
5. **Oblast, kterou člověk otevírá zřídka, je na kořeni jeden řádek** se součtem a vede na vlastní
   stránku.
6. **Nejvýš jedna vysvětlující poznámka na obrazovku.**
7. **V hlavičce nejvýš dvě ikony vpravo.**

## Návrh pro Finance

Prototyp obou kroků vedle dnešního stavu: `docs/prototypes/2026-12-09-finance-lightness.html`
(spouštěcí konfigurace `docs`, port 8766).

### Krok 1: bez nových obrazovek

- Úvěry a pojistky vždy jako řádky (název + číslo), ne dlaždice. Účty zůstanou dlaždicemi.
- Data plateb jen v „Nejbližší platby", zkrácených na tři řádky. Z řádků úvěrů a pojistek zmizí.
- Pryč „celkem …" z hlavičky Účtů a podtitul s počty.
- Změřeno na prototypu (tři účty, tři úvěry, tři pojistky): z 2,5 obrazovky na 2,1 a z 50 údajů
  s číslem na 36. Délku dál drží karta hotovosti s grafem; tu řeší až krok 2.
- **Postaveno 9. 12.** (větev `feat/finance-lightness-step1`). V aplikaci nad ukázkovým profilem
  (3 účty, 2 úvěry, 5 pojistek): z 2,4 obrazovky na 1,9, ze 111 textů na 74 a z 52 údajů s číslem
  na 35. Platby téhož dne se v seznamu nedělí, takže tři řádky mohou být čtyři.

### Krok 2: Finance jako Majetek (chce prototyp)

- Nahoře hotovost: číslo a řádek se změnou; graf se rozbalí klepnutím.
- **Účty** jako dnes (denní použití, jeden tap na detail).
- **Úvěry** jedna dlaždice (nesplaceno, počet) → nová stránka Úvěry se seznamem.
- **Pojištění** jedna dlaždice (ročně, počet) → nová stránka Pojištění; na ni se přesune filtr
  typu, ukončené pojistky a export, takže `···` na Financích zmizí nebo zůstane jen s řazením.
- **Nejbližší platby**, tři řádky, „Zobrazit vše".
- Na prototypu 1,5 obrazovky a 29 údajů s číslem, a délka neroste s počtem úvěrů a pojistek.
  Cena: konkrétní úvěr nebo pojistka je 2 tapy od Financí místo jednoho tapu s posunem.

## Návrh pro Cashflow

Prototyp: `docs/prototypes/2026-12-09-cashflow-lightness.html` (dnešek, krok 1, krok 2). Čísla
jsou změřená na prototypu s devíti kategoriemi výdajů, z toho šest s limitem.

| | Dnes | Krok 1 | Krok 2 |
|---|---|---|---|
| Délka (obrazovek) | 2,9 | 2,2 | 1,9 |
| První kategorie začíná (obrazovek od shora) | 1,08 | 0,85 | 0,52 |
| Údajů s číslem | 56 | 30 | 22 |

- **Krok 1, jen ubrat:** pořadí zůstává. Pryč karta Výdajových plánů, poznámka o neskončeném
  období a opakované součty. Kategorie je název a částka; s limitem přibude pruh a „zbývá …",
  překročený limit je červeně. Pruh nemá značku dneška, takže odpadá její vysvětlivka. Příjmy
  a převody jsou jednořádkové, zůstává jedna poznámka.
- **Krok 1 postaven 9. 12.** (větev `feat/cashflow-lightness-step1`). V aplikaci nad ukázkovým
  profilem (7 kategorií výdajů, 5 s limitem): z 2,4 obrazovky na 1,75, ze 79 textů na 54 a ze
  48 údajů s číslem na 26. Podíl kategorie na výdajích a značka dneška se přestěhovaly do detailu
  kategorie (řádek pod hlavní kartou). Limit se z řádku už neupravuje klepnutím na částku; zůstává
  tažení doprava, dlouhý stisk a „Rozpočty".
- **Krok 2, kategorie nahoře:** kategorie hned pod čísly, pět největších a každá nad limitem,
  zbytek za „Všechny kategorie"; filtr a řazení v `···`; graf dvanácti měsíců jako poslední sekce.

## Návrh pro detail účtu

**Rozhodnuto 10. 12.: detail účtu zůstává, jak je.** Graf zůstatku nahoře vlastníkovi nevadí, ani
jeden krok se nestaví. Návrh níže zůstává jen jako záznam toho, co se zvažovalo.

Prototyp (dnešek, krok 1, krok 2) je smazaný. Čísla jsou změřená na něm; v aplikaci
nad ukázkovým profilem začíná první platba na 1,27 obrazovky a před ní je 24 míst k tapnutí, takže prototyp dnešku odpovídá.

| | Dnes | Krok 1 | Krok 2 |
|---|---|---|---|
| První platba začíná (obrazovek od shora) | 1,31 | 0,58 | 0,50 |
| Plateb vidět bez posunu | 0 | 3 | 4 |
| Ovladačů před první platbou | 24 | 8 | 5 |

Seznam plateb je nekonečný, takže graf a Toky nejdou dát pod něj; zbývá je sbalit, nebo jim dát
vlastní stránku.

- **Krok 1, vývoj sbalený:** karta nahoře říká zůstatek a změnu za 30 dní. Graf s přepínačem
  období, dlaždice (Změna letos, Průměr / měs., Roční úrok) a Toky se sbalí za „Vývoj a toky"
  v rohu karty. Klepnutím se rozbalí na místě a stránka je přesně ta dnešní, včetně výběru měsíce
  v Tocích, který zužuje seznam.
- **Krok 2, vývoj na vlastní stránce:** karta se zůstatkem vede na stránku „Vývoj a toky".
  „Transakce za měsíc" pod Toky vrátí zpět na platby toho měsíce a měsíc zůstane nad seznamem
  jako štítek, který jde zrušit. Nad seznamem je jen hledání s tlačítkem filtru; Příchozí
  a Odchozí se stěhují do filtru a počet plateb se ukáže, až když je seznam zúžený.
- **Účet bez plateb** (jen ručně zapsané zůstatky) si v obou krocích nechává graf rozbalený,
  protože nic jiného na stránce nemá.
- Tlačítka pod kartou (Změnit zůstatek, Importovat výpis / Přidat transakci) neměním; jejich
  pořadí jste určil 6. 12.

## Návrh pro Přehled

**Rozhodnuto 10. 12.: Přehled zůstává, jak je.** Ani jeden krok se nestaví. Návrh níže zůstává
jen jako záznam toho, co se zvažovalo.

Prototyp (dnešek, krok 1, krok 2) je smazaný. Čísla jsou změřená na něm; prototyp
ukazuje běžný profil bez karty ukázky a bez karty Údržba.
V aplikaci nad ukázkovým profilem má Přehled 2,3 obrazovky, z toho karta ukázky 0,4; bez ní 1,9
a poslední pohyby začínají na 1,4 obrazovky, takže prototyp dnešku odpovídá.

| | Dnes | Krok 1 | Krok 2 |
|---|---|---|---|
| Délka (obrazovek) | 2,08 | 1,68 | 1,65 |
| „Co vás čeká" začíná (obrazovek od shora) | 0,78 | 0,75 | 0,63 |
| Poslední pohyby začínají (obrazovek od shora) | 1,46 | 1,06 | 0,94 |
| Údajů s číslem | 39 | 26 | 26 |

Čisté jmění s grafem a přepínačem období zůstává v obou krocích, jak je (10. 12.: graf nahoře
nevadí).

- **Krok 1, jen ubrat:** pořadí zůstává. Pryč „Rozložení majetku" (prstenec a pět řádků, jedenáct
  čísel), protože je první obrazovkou Majetku. Tři dlaždice říkají jen své číslo, bez třetího
  řádku se změnou a bez „na účtech"; změna zůstává u čistého jmění.
- **Krok 2, co se mění, výš:** navíc tři čísla uzavírají kartu čistého jmění jako jeden řádek
  místo tří dlaždic, hned pod kartou je „Co vás čeká" a „Poslední pohyby" a Projekce je poslední
  řádek stránky. Délku proti kroku 1 skoro nemění, mění pořadí: čtyři bloky místo šesti.
- Cena kroku 1: rozložení majetku je o tap dál a na Přehledu nezbyde odkaz „Majetek ›". Cena
  kroku 2: Projekce odchází z místa pod dlaždicemi, které jste určil 7. 12., a Přehled se od
  stolní aplikace liší víc než dnes.
- Karta ukázky (0,4 obrazovky na úvodní obrazovce ukázkového profilu) a karta Údržba v návrhu
  nejsou; jsou z 4. až 7. 12. a neměním je.

## Navržené pořadí

1. Finance krok 1 (L1–L4). Hotovo 9. 12.
2. Cashflow: kategorie nad graf, pryč karta plánů, štíhlejší řádek, poznámky (L9–L12). Krok 1
   hotov 10. 12.
3. Detail účtu: platby hned pod zůstatkem, vývoj a toky za přepínačem nebo pod nimi (L13).
   Zamítnuto 10. 12., zůstává dnešní stav.
4. Přehled: pryč Rozložení, dlaždice bez třetího řádku (L7, L8). Zamítnuto 10. 12., zůstává
   dnešní stav.
5. Finance krok 2 s prototypem (L1, L5, L6).
6. Sbalené sekce v detailech (L14–L16), `+` s transakcí (L19).
7. Pravidla do design systému.

## Kde návrhy jdou proti vašim nedávným rozhodnutím

- **Graf hotovosti na Financích** (8. 12., „jako na Majetku"): L5 navrhuje ho sbalit.
- **Dlaždice varianta B** (8. 12.): na Majetku funguje; pro úvěry a pojistky navrhuji řádky
  nebo jednu souhrnnou dlaždici.
- **Ozubené kolo na všech čtyřech kořenech** (8. 12.): spolu s `+` a `···` dělá čtyři ovladače
  v hlavičce (L6). Stačilo by na Přehledu.
- **Majetek si drží graf, rozsah a legendu** (6. 12.): neměním, jen pak nemá smysl totéž
  rozložení opakovat na Přehledu (L7).

## Co audit nepokryl

- Skutečné zařízení, tmavý vzhled, větší písmo, Android.
- Jiné jazyky. Delší slova (němčina, polština) dělají dlaždice vyšší, takže L2 a L4 tam budou
  horší než v češtině.
- Formuláře a listy (přidání transakce, import, úpravy), první spuštění, prázdné stavy.
- Profil s mnoha položkami (od šesti v sekci se dlaždice mění na řádky; nezkoušeno naživo).
