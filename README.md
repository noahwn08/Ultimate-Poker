# Pokerbord v3 – Texas Hold'em med Google-login og coins

Log ind med Google, få 5.000 kr i startbonus og hent en gratis bonus hver dag. Opret borde med dine egne blinds og min./maks. buy-in. Det, du køber ind for, bliver trukket fra din balance, og når du rejser dig, går dine chips tilbage.

## Nyt i v3
- Log ind med Google, så ingen kan tage dine coins
- Coin-balance pr. person, der bliver husket (med database)
- 5.000 kr i startbonus og 5.000 kr i dagsbonus (hentes hver 24. time)
- Liste over åbne borde, private borde med kode og en liste over de rigeste spillere
- Den, der opretter et bord, vælger blinds, min./maks. buy-in, tid pr. tur og om bordet er offentligt
- "Køb flere chips" mellem hænderne (op til maks. buy-in)
- Bliver serveren genstartet midt i et spil, får alle deres chips fra bordet tilbage

## Opsætning (én gang)
Spillet virker uden opsætning, men så er der kun et testlogin med navn, og coins bliver glemt, når serveren sover. Sæt de tre ting nedenfor op i Render under **Environment**.

### 1. Database (Upstash, gratis)
1. Opret en konto på upstash.com, og opret en **Redis**-database (vælg en region i Europa).
2. Kopiér `UPSTASH_REDIS_REST_URL` og `UPSTASH_REDIS_REST_TOKEN` fra afsnittet **REST API**.
3. Indsæt dem i Render under **Environment** med præcis de navne.

### 2. Google-login (gratis)
1. Gå til console.cloud.google.com, og opret et projekt (fx "Pokerbord").
2. Gå til **Google Auth Platform**. Udfyld app-navn og din e-mail, og vælg målgruppen **External**.
3. Vælg **Clients → Create client**, og vælg typen **Web application**.
4. Skriv din Render-adresse under **Authorized JavaScript origins**, fx `https://poker-bord.onrender.com` (uden / til sidst). Vil du også teste på din egen computer, så tilføj `http://localhost` og `http://localhost:3000`.
5. Tryk **Create**, og kopiér dit **Client ID**. Det ender på `.apps.googleusercontent.com`.
6. Indsæt det i Render under **Environment** med navnet `GOOGLE_CLIENT_ID`.

Når de tre variabler er gemt, genstarter Render selv, og så er login-knappen "Log ind med Google".

## Kør det på din egen computer
1. Installer Node.js (LTS) fra nodejs.org.
2. Åbn Terminal i mappen, og skriv `npm install` og derefter `npm start`.
3. Gå ind på http://localhost:3000

## Render
- Build command: `npm install`
- Start command: `npm start`
- Instance type: Free
