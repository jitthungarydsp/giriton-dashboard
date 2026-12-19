# Műszakadatok írási terhelése

A `sql/optimize_roster_sync.sql` migráció után a futári műszak-feliratkozások táblája nem írja újra azt a sort, amelynél csak a `fetched_at` és az `updated_at` tér el. Ez a két mező ezért a sor legutóbbi tényleges változását mutatja, nem a legutóbbi lekérést.

A friss szinkron lefedettségét külön tárolja a `courier_hub_roster_sync_checkpoint`: a raktárak, a dátumtartomány, a kezdés és befejezés ideje, az elemszám és az eredmény (`complete` vagy `partial`) szerepel benne. A csak blokkokat lekérő (`--skip-roster`), illetve hibás vagy nem elérhető napi forrással végződő futás részleges. A táblát csak a service role érheti el. A checkpoint csak a futári feliratkozásokra vonatkozik; a foglalások feldolgozása még futhat a rögzítésekor.

A műszakblokkok tábláját ez a migráció nem módosítja: annak időbélyeg-frissítése a kapacitástörténet felvételeit is kiváltja. A Hub mai eltéréseinek lekérdezése Worker-isolate-onként legfeljebb 60 másodpercig újrahasznosul. Sikertelen és 10 000 soros, esetleg csonkolt eredmény nem kerül cache-be; az egyidejű kérések osztoznak a már folyó lekérdezésen. A külön Worker-isolate-ok külön cache-t használnak.

Telepítéskor az SQL-migrációt és az azt használó jobot összehangoltan kell élesíteni. A migráció után a sorok időbélyegeit fogyasztó külső rendszereket is ellenőrizni kell, mert a `fetched_at` jelentése az érintett táblában megváltozik. Az eredményes frissesség ellenőrzéséhez a checkpoint `result`, `completed_at` és dátumtartomány mezőit kell használni.
