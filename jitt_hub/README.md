# JITT Hub login template

Tiszta bejelentkező oldal sablon a `jitt.hu` alatti Hub indulásához.

## Indítás

Nyisd meg az `index.html` fájlt böngészőben.

## Cloudflare deploy

A repo gyökerében lévő `wrangler.toml` ezt a mappát szolgálja ki:

- Worker entry: `jitt_hub/worker.js`
- Assets directory: `jitt_hub`

Ha Cloudflare Pages képernyőn állítod be:

- Framework preset: `None`
- Build command: üres
- Build output directory: `jitt_hub`

## Tartalom

- Bejelentkező képernyő
- JITT Hub arculati induló felület
- Üres, később beköthető belépési logika

## Következő lépés

Erre kerülhet rá később:

- valódi belépés,
- futár 360 nézet,
- Hub műszakadatok,
- Excel alapú elszámolás.

## Futár 360° élő státuszok

A Futár 360° az aktuális napon 30 másodpercenként lekéri a futár állapotát.
A Worker a Kifli Hubot közvetlenül olvassa a Supabase privát
`hub-session-cache` tárolójában megosztott munkamenettel. Ehhez szolgáltatási
jogosultságú Supabase-kulcs szükséges. A `COURIER_HUB_COOKIE` vagy a
`COURIER_HUB_AUTHORIZATION` közvetlenül is megadható Worker-titokként.
Hiba esetén a felület a mentett állapotot és annak időpontját mutatja.

## Jobok

A JITT Hub adminisztrátori **Jobok** menüje a repo foglalási, MűszakPro- és elszámolási GitHub Actions-futásait követi. Az indítható jobok a `main` ágon futnak. A PWA kötegelt műszakművelet és beosztásfrissítés a PWA-ban létrejövő kérelemhez tartozik, ezért a Jobok nézetben a futásuk követhető.

A kapcsolat a `JITT_HUB_GITHUB_TOKEN` Cloudflare Worker secretet használja. Állíts be a `jitthungarydsp/giriton-dashboard` repóra korlátozott fine-grained tokent **Actions: Read and write** jogosultsággal.

```sh
wrangler secret put JITT_HUB_GITHUB_TOKEN
```

## Elszámolási Excel-feltöltő

A varázsló külön Hub-szolgáltatást használ. Futtasd a
[`sql/hub_invoice_workbooks.sql`](../sql/hub_invoice_workbooks.sql) migrációt,
majd telepítsd a `render.yaml` fájlban definiált `jitt-hub-invoice` szolgáltatást.

- A szolgáltatás beállításai a `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` és a
  Hubbal közös `HUB_INVOICE_API_SECRET`.
- A `jitthub` Workernek a szolgáltatás HTTPS-címe kell `HUB_INVOICE_API_URL`
  változóként és a közös `HUB_INVOICE_API_SECRET` secretként.
- Az eredeti fájlok a privát `hub-invoice-archive` tárolóba kerülnek. A
  `public."HUB_INVOICE_RAW"` és a `public."HUB_INVOICE_WORK"` táblák a Hub
  feltöltéseit, illetve havi munkapéldányait tartalmazzák.


### Hub snapshot publikálás a PWA-ba

A Hub ugyanabba a három `settlement.courier_finance_snapshot*` táblába ment verziókat,
amelyeket a DevTest és a PWA már használt. A PWA csak adatbázist olvas; nincs közvetlen Hub-lekérés,
nem szükséges `HUB_FINANCE_URL`, és a feltöltések nem keverednek a DevTest import-sessionökkel.

Telepítés: futtasd a `sql/hub_pwa_finance_period.sql`, majd a
`sql/hub_publish_finance_snapshots.sql` migrációt. A meglévő
`sql/settlement_courier_finance_snapshot.sql` objektumok előfeltételek.
A migráció önmagában nem publikál és nem küld értesítést.

Napi feladatok → elszámolási hónap → PWA havi elszámolás:
- Rejtett: csak a rejtést menti, futár nem lát összegeket.
- Másik fázis: előbb elkészíti az összes futár teljes snapshotját; csak a sikeres,
  egy tranzakcióban végzett mentés után állítja át a megjelenítést.
- Hiányos számításnál a publikálás hibával leáll, nem nyitja meg a hónapot.
- A snapshot tartalmazza az összegeket, darabszámokat, rendszám- és telefonnap-bontásokat,
  korrekciókat és bónusz/malusz részleteket.
- Változatlan pénzügyi adatok és részletek mellett nem készül új verzió.
- Új verziónál az öt havi munkafolyamatlépés újra nyitott lesz, és az előző automatikus TIG
  érvényét veszti, ahogy a DevTest snapshot-frissítésénél. Lezárt kifizetés nem íródik át.
- Sikeres Hub-módosítás után háttérfrissítés fut; a Worker ötpercenkénti cronja
  az adatbázisba más jobok által beírt változásokat is követi, megnyitott oldal nélkül.
- A PWA a kiválasztott havi forráshoz tartozó legújabb mentett verziót olvassa.
  Megnyitott oldalon kétpercenként, illetve visszatéréskor tölti újra.


A „Pénzügyi snapshot mentése mindenkinek” gomb a teljes futárnévsort a kiválasztott
Hub Excel vagy API forrásból, futáronként külön menti az admin számára fenntartott
`hub_finance_prepared_snapshot` táblába. A futár PWA-megjelenítése, a korábban
publikált snapshot és a munkafolyamat státusza nem változik. A mentett előkészítés
a futár pénzügyi munkalapján látható; a későbbi publikálás az aktuális adatokat
újraszámolja. A sikertelen futárok a művelet végén megjelennek. A telepítéshez a
`sql/hub_finance_prepared_snapshot.sql` migráció szükséges.

Futár státuszok: a futár neve helyben nyitja le a vízszintes kártyarácsot.
A kiválasztott kártya részletei felugró ablakban jelennek meg. A sor Publikálás gombja
külön futár–hónap beállítást ment a `hub_pwa_finance_courier` táblába;
ez megelőzi a havi alapbeállítást, és más futár láthatóságát nem módosítja.
Az egyéni forrásokat a háttérfrissítés is külön követi.
A korábban futtatott `hub_pwa_finance_period.sql` migrációt futtasd újra az új
futárszintű tábla felvételéhez, majd futtasd a `hub_publish_finance_snapshots.sql` fájlt.


### Havi áttekintő erőforrásigénye

A `sql/hub_dashboard_finance_totals.sql` migráció egy olvasási projekciót ad hozzá.
A fő áttekintő ezen keresztül csak a legfrissebb snapshotok számszerű összegeit kapja meg,
a teljes forrásadatok és történeti verziók betöltése nélkül. Régebbi adatbázison
kompatibilis, kisebb mezőkészletű lekérdezést használ. Az összegek változatlanok.

### Kártyatételek szerkesztése publikálás előtt

Telepítéskor futtasd újra a `sql/hub_publish_finance_snapshots.sql` fájlt,
utána a `sql/hub_finance_workbench.sql` migrációt, majd telepítsd a Workert,
a Hub statikus fájljait és a PWA Python-kiszolgálóját. A migráció nem publikál adatot.

A Futár státuszok nézetben a futár nevénél megnyitható kártyákhoz összeg,
szöveg és érvényességi dátum adható. Az alapértelmezett dátumtartomány az
utolsó feltöltött, aktív Hub Excel hónapjának első és utolsó napja.
A darabszámkártyák mennyiséget, a CT-státusz szöveget módosít; ezek nem pénzügyi tételek.
A pénzösszeg minden átfedő hónapban egyszer számít, időarányosítás nélkül.

- **Mentés:** a tétel csak az admin munkapéldányába kerül. A
  `settlement.hub_finance_draft_preview` nézet az új összegeket mutatja.
- **Újraszámítás:** az aktuális Hub-forrásból frissíti a számítási alapot,
  megtartja a munkapéldányhoz adott tételeket. A PWA snapshotja nem változik.
- **Elvetés:** törli a publikálatlan munkapéldányt és a hozzá tartozó új tételeket;
  az utolsó mentett snapshot tér vissza. Ha még nincs snapshot, ezt jelzi a felület.
- **Mentés és Publikálás:** a munkapéldány teljes tartalmából új snapshot és
  futárszintű megjelenítési beállítás készül egy tranzakcióban. A publikált kézi
  tételek a következő Hub-számításokba és PWA-részletezésbe is bekerülnek.

A munkapéldányt a háttérfrissítés nem publikálja. Párhuzamos szerkesztésnél
verzióellenőrzés, közben érkező új snapshotnál újraszámítási kötelezettség védi
az adatokat. Lezárt kifizetés nem módosítható. A korábbi TIG-, számla- és
kifizetési folyamat a meglévő snapshotlogikát követi.

A Futár 360 → Pénzügy ugyanazt a futár–hónap munkapéldányt és mentett snapshotot
használja. A kiválasztott kártya felviteli űrlapja a jobb oldali részletező sávba
kerül; az újraszámítás és elvetés a felső összeget is frissíti.

A TIG, Számlafeltöltés, Számlaellenőrzés és Kifizetés menüpont külön nézetet nyit.
A TIG-generálás a PWA meglévő generátorát, a feltöltés az admin számlafeltöltést,
az ellenőrzés a legújabb havi számlák meglévő validátorát használja.
A KP-s számla a havi elszámolás KP-s dokumentumaként kerül mentésre.
A kifizetés rögzítése a meglévő `pwa_close_monthly_payment` tranzakcióval történik.

A Worker a `/api/internal/hub-finance-workflow` PWA-végpontot rövid élettartamú,
HMAC-aláírt kérésen keresztül éri el; feltöltésnél a fájl hash-e is az aláírás része.
Ehhez a Hub és a PWA kiszolgáló új változatát is telepíteni kell; új secret nem kell.
A menük megnyitása nem módosít státuszt és nem publikál. Módosító műveletnél
ellenőrizzük a snapshotot, a munkapéldányt és a lezárást. A munkapéldány mellett
a kifizetés lezárását az adatbázisban is tiltja a migráció.

A TIG-nézet a futár PWA-jával közös `pwa/tig-preview.js` megjelenítőt használja,
a PWA saját stíluslapjával, elkülönített előnézeti keretben. A vevő/eladó adatai,
a dátumok, az adózási sorok, a végösszeg és a külön KP-s bontás így azonosak.
A PDF-letöltés is a PWA meglévő `workflow_tig_pdf_for_user` generátorát hívja,
futár-, hónap- és snapshot-ellenőrzéssel. A megtekintés nem fogad el dokumentumot.
Ehhez a PWA backendjén is a legfrissebb `main` verziónak kell futnia;
régi végpont vagy HTML-válasz esetén a Hub külön jelzi a szükséges frissítést.

A Futár 360 → Pénzügy → **PWA – Elszámolás** külön, csak megtekintésre szolgáló
menüpont. A PWA és a Hub kártyáit a közös `pwa/settlement-preview.js` jeleníti meg,
a PWA saját stílusaival, ugyanabból a mentett pénzügyi bontásból. A lenyitható
tételek, darabszámok, rendszámok és az aktuális elfogadási állapot is megjelenik;
a késési és túramegfelelési naplisták a meglévő PWA-lekérdezést használják.
A nézet nem fogad el összeget, nem indít reklamációt és nem publikál.
A rejtett hónapot külön jelöli, a munkapéldány helyett a PWA mentett adatait mutatja.
Ehhez a változathoz új SQL nem kell; a Hub és a PWA frontend/backend telepítése szükséges.

A számlaellenőrzési és feltöltési nézet az adatlap már betöltött havi adatait
azonnal mutatja, a műveleti gombok a friss számlázási feltételekig inaktívak.
A kifizetés nézet nem kér külön TIG-előnézetet; a rögzítés a kiszolgálón továbbra
is újraellenőrzi a feltételeket. Az áttekintő ugyanazt a már beolvasott snapshotot
használja fel a TIG-számításhoz, és csak a TIG fül kér teljes HTML-előnézetet.
A Paraméterértékek 2.0 olvasása a Workerből közvetlenül a kiválasztott közös
adatbázistáblára megy; a többi csoport kattintáskor töltődik be. A helyi
gyorsítótár 30 másodperces, mentés és autószinkron után érvénytelenítjük.
A TIG- és PWA-előnézetek blokkoló adatbázis-munkája a PWA kéréskezelőjétől
elkülönített szálon fut. A futár feloldása, a snapshot és a munkapéldány-jelzés
párhuzamosan töltődik; a PWA-kártyák és a havi státuszok szintén párhuzamosan.
Hub snapshotnál a már beolvasott példányt használjuk újra, DevTest-forrásnál
a teljes korábbi forrásbetöltés megmarad a részletek megőrzéséhez.
