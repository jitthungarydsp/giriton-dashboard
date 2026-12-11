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


### Hub elszámolás a PWA-ban

1. Futtasd a `sql/hub_pwa_finance_period.sql` migrációt.
2. A PWA szolgáltatáson állítsd be a `HUB_FINANCE_URL` változót a Hub HTTPS-címére.
   Mindkét szolgáltatás ugyanazt a Supabase service role kulcsot használja; a kulcs a böngészőbe nem kerül.
3. Napi feladatok → elszámolási hónap → PWA havi elszámolás: válaszd ki a havi forrást és fázist.
   Alapértelmezés: novembertől Hub Excel, korábbi hónapokra DevTest; minden új Hub-fázis rejtett.
4. Rejtett állapotban a futár nem kap pénzügyi értékeket. Admin előnézet működik.
   A kapcsolat beállítása nélkül a PWA korábbi működése marad érvényben.
5. A PWA a Hub tényleges számítását kéri le újra, nem másol import-sessiont és nem ír DevTest snapshotot.
   Megnyitott elszámolási nézet kétpercenként, illetve az oldalra visszatéréskor frissít.
   Az éles adatbázis, a forrásválasztás és a futárláthatóság telepítéskor nem változik automatikusan.
