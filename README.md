# WP AI Optimizer

Kisi bhi website ko scan karta hai, Site Health Score deta hai, aur WordPress site ko plugin ke zariye ek click mein optimize karta hai.

## 1. Apne computer par chalayen

1. https://nodejs.org se **Node.js** (LTS version) install karen.
2. ZIP ko extract karen aur `wp-ai-optimizer` folder kholen.
3. Us folder mein terminal kholen (Windows: address bar mein `cmd` likh kar Enter).
4. Yeh likhen:

       npm start

5. Browser mein kholen: http://localhost:3000

`npm install` ki zaroorat nahi, kyunke koi extra package nahi hai.

**Note:** `index.html` par double click karne se scan nahi chalega. Scan ke liye server chalna zaroori hai.

## 2. WordPress plugin

Plugin ki zip yahan hai: `public/downloads/wp-ai-optimizer.zip`

1. Pehle site ka **backup** len. Behtar hai ke pehle test site par chalayen.
2. WordPress mein: Plugins > Add New > Upload Plugin > zip chunen > Activate.
3. Menu mein **AI Optimizer** kholen aur **Optimize my site** dabayen.
4. Website se connect karne ke liye **Create connection key** dabayen, key copy karen, aur apni scan report mein paste karen. Key sirf ek dafa dikhti hai.

Kuch kharab lage to **Undo last change** dabayen.

- Agar pehle se koi cache plugin laga hai (WP Rocket, LiteSpeed Cache waghera), to Page cache sirf ek plugin mein on rakhen.
- **Defer scripts** jaan boojh kar off hai. On karne ke baad menu, slider aur forms check karen.
- Lazy load aur WebP purani tasveeron ka size kam nahi karte. WebP sirf nayi uploads par lagta hai.

## 3. Online publish karen

Aisi hosting chahiye jo **Node.js apps** chalati ho (version 18 ya us se naya). Sirf PHP wali hosting par scanner nahi chalega.

1. Hosting mein naya Node.js app banayen aur is folder ki files upload karen.
2. Start command: `npm start` (entry file: `server.js`).
3. Environment variable lagayen: `TRUST_PROXY=1` (jab app hosting ke proxy ke peeche ho, jo aam tor par hota hai).
4. Domain connect karen aur SSL (HTTPS) on karen.

`PORT` hosting khud deti hai. `ALLOW_PRIVATE_HOSTS=1` sirf apne computer par local sites test karne ke liye hai. **Live site par ise kabhi na lagayen.**

## Folders

| Jagah | Kaam |
| --- | --- |
| `public/` | Website: HTML, CSS, JavaScript, fonts |
| `server.js` | Backend server aur API |
| `lib/scan.js` | Website scan karta hai |
| `lib/score.js` | Score aur recommendations. Points aur targets yahan badlen |
| `lib/safe-fetch.js` | Private networks ko scan hone se rokta hai |
| `lib/plugin-client.js` | WordPress plugin se baat karta hai |
| `wordpress-plugin/` | Plugin ka source code |
| `test/` | Automatic tests: `npm test` |

Plugin ka code badlen to `wordpress-plugin/wp-ai-optimizer` folder ki nayi zip bana kar `public/downloads/` mein rakhen.

## Score kaise banta hai

Har check ke points hain (server ki speed, page ka size, images, scripts, cache, HTTPS waghera). Jo check is page par lagu nahi hota, woh score mein shamil nahi hota. Recommendations tay-shuda rules se banti hain, kisi AI model se nahi.

Fonts: Bricolage Grotesque aur Instrument Sans (SIL Open Font License).
