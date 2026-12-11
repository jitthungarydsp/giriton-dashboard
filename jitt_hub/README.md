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
