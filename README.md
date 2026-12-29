# Al-Ahad Enterprise

Khajur ke business ke liye billing, stock, customers, payments, kharche aur reports ka software. Computer aur phone dono par chalta hai, light aur dark mode ke saath.

## Shuru karna

1. [Node.js](https://nodejs.org) ka LTS version install karein (22.18 ya usse naya).
2. **Al-Ahad Enterprise.cmd** par double-click karein. Pehli baar internet chahiye aur kuch minute lag sakte hain.
3. Browser mein `http://localhost:4100` khulega. Apna owner account banayein.
4. **Settings > Business and GST** mein pata, state aur GSTIN bharein. GSTIN khaali rahega to bill par GST nahi lagega.
5. **Settings > Invoices and UPI** mein UPI ID bharein, taaki bill par QR code aaye.
6. **Inventory** mein variety jodein, phir **Add stock** se maal, expiry aur kharid ka daam.

Kaam karte waqt kaali window khuli rakhein. Use band karne se dukaan ka software band hota hai, data surakshit rehta hai.

Mac ya Linux par: `npm ci`, `npm run build`, phir `npm run launch`.

### Pehle demo dekhna ho

```
npm ci
npm run build
npm run demo
```

`http://localhost:4101` kholein. Login `data-demo/DEMO-LOGIN.txt` mein milega. Demo ka data asli dukaan se bilkul alag rehta hai.

### Online demo (Vercel)

GitHub par push karte hi Vercel demo ko live kar deta hai. Isme server ya database nahi chahiye: poora software dekhne wale ke browser mein, sample data ke saath chalta hai.

- Jo bhi likhein woh sirf usi browser mein rehta hai aur page refresh karte hi hat jaata hai. **Asli hisaab ismein na rakhein.**
- Sign in, password aur backup demo mein nahi hain. Woh asli software mein hain.
- Computer par dekhne ke liye `npm run build:demo` chalayein; files `dist-demo` folder mein banti hain.

## Roz ka kaam

- **New sale** (computer par `N` dabayein): variety ka naam likhein, Enter, quantity likhein, Enter. Bill save hote hi stock apne aap kam hota hai, aur jis batch ki expiry pehle hai wahi pehle nikalta hai.
- **Payment**: poora, baanta hua (cash, UPI, bank) ya udhaar. Udhaar ke liye customer chunna zaroori hai.
- **Bill galat ban gaya?** Bill kholein aur **Cancel invoice** karein. Stock wapas aata hai aur refund likha jaata hai. Bill number kabhi mitta nahi, GST ke liye yahi sahi tareeka hai.
- **Staff account** (Settings > Team): staff bill bana sakta hai, par munafa, kharid ka daam aur reports nahi dekh sakta.

## WhatsApp

**Send on WhatsApp** customer ki chat kholta hai jisme bill ka message likha hota hai. Bhejne ka button aap dabate hain. WhatsApp ka link apne aap PDF attach nahi karne deta, isliye:

| Kahan | Kya hota hai |
| --- | --- |
| Computer | PDF download hoti hai aur chat khulti hai. PDF chat mein attach karein. |
| Phone, https address par | Phone ka share menu PDF ke saath khulta hai. |
| `PUBLIC_URL` set ho | Message mein bill ka link bhi jaata hai. |

## Settings file (.env)

`.env.example` ko `.env` naam se copy karein, badlaav karein, aur software dobara chalayein.

**Phone par chalana (dukaan ke Wi-Fi par).** `HOST=0.0.0.0` likhein. Start hone par window mein phone ka address dikhega. Windows Firewall pooche to sirf Private network allow karein.

**Cloud database.** Neon ya Supabase jaisi jagah PostgreSQL banayein aur uska address `DATABASE_URL` mein likhein. Purana data le jaane ke liye:

1. Settings > Backups > **Back up now**, phir file download karein.
2. `DATABASE_URL` likhkar software dobara chalayein aur owner account banayein.
3. Settings > Backups mein wahi file **Import** karein, phir **Restore**.

**Backup.** Har 24 ghante mein apne aap banta hai aur aakhri 30 rakhe jaate hain. `BACKUP_DIR` ko OneDrive ya Google Drive ke folder par set karein, taaki computer kharab hone par bhi data bache.

**Internet par chalana.** https wale server par `PUBLIC_URL` aur ek lamba `SETUP_TOKEN` zaroor set karein. Token pehla owner account banate waqt poocha jaata hai.

> `.env`, `data` aur `backups` mein aapka asli data hota hai. Inhe kabhi GitHub par na daalein. `.gitignore` inhe pehle se rokta hai.

## GST

Nayi variety mein HSN 080410 aur 5% GST pehle se bhara aata hai aur badla ja sakta hai. Taaza khajur par chhoot ho sakti hai. Sahi rate apne CA se pakka karein.

## Developers

| Command | Kaam |
| --- | --- |
| `npm run dev` | Live reload ke saath development |
| `npm test` | Saare tests |
| `npm run typecheck` | TypeScript jaanch |
| `npm run build` | Interface banana (code badalne ke baad zaroori) |
| `npm run backup` | Command line se backup (software band hone par) |

`server` mein API, database aur PDF hai, `web` mein React interface, aur `shared` mein GST ka hisaab jo dono istemal karte hain. Poori jaankari [docs/SPEC.md](docs/SPEC.md) mein hai.
