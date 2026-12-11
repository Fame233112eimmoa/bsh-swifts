# BSH Swifts

Package tracking website for BSH Swifts, an international shipping and courier company.
Plain HTML, CSS and vanilla JavaScript (ES modules), with Firebase Authentication and Cloud Firestore as the backend. No build step, no frameworks.

- **Customer side:** homepage with tracking (up to 10 numbers at once), live tracking page, sign up / log in (email or Google), a "My Shipments" dashboard, and a floating help and chat button on every page.
- **Admin side (`/admin`):** overview stats, create shipments, a searchable shipments table, one-click status updates, and a Messages inbox for live chat.

---

## Project structure

```
index.html            Homepage (tracking, services, how it works, network, support)
track.html            Tracking result page (track.html?id=BSH...)
login.html            Customer log in
signup.html           Customer sign up
dashboard.html        My Shipments (signed-in customers)
privacy.html          Privacy policy (starter text, have it reviewed)
terms.html            Terms of service (starter text, have it reviewed)
admin/login.html      Admin log in
admin/index.html      Admin dashboard
css/styles.css        Design tokens (CSS variables) and customer styles
css/admin.css         Admin styles
js/config.js          Brand, contact details, SITE_URL, hubs, services, statuses, countries
js/firebase-config.js Firebase setup (exports app, auth, db)
js/utils.js           Dates, tracking IDs, validation, toasts
js/icons.js           Line icons and the logo mark
js/layout.js          Shared header and footer
js/auth.js            Sign-in helpers and login/signup page logic
js/home.js            Homepage logic
js/track.js           Tracking page logic (live with onSnapshot)
js/dashboard.js       My Shipments logic
js/admin.js           Admin dashboard logic
js/admin-login.js     Admin login logic
js/admin-chats.js     Admin Messages inbox (live chat)
js/chat-widget.js     Floating help and chat button (customer pages)
js/help-content.js    Instant answers used by the help button
assets/               Favicon, touch icon, social share image
firestore.rules       Firestore security rules
robots.txt, sitemap.xml, vercel.json, .gitignore
```

To change the company name, tagline, support email or phone, edit `js/config.js`.

---

## 1. Run it locally (VS Code Live Server)

The site uses ES modules, so it must be served over `http://`. Opening the files directly (`file://`) will not work.

1. Install [Visual Studio Code](https://code.visualstudio.com/).
2. In VS Code, open the **Extensions** panel, search for **Live Server** (by Ritwick Dey) and install it.
3. Choose **File > Open Folder** and open the `bshswifts` folder itself (not a parent folder). The site uses paths that start with `/`, so this folder must be the server root.
4. Right-click `index.html` and choose **Open with Live Server**.
5. The site opens at `http://127.0.0.1:5500`.

Google sign-in works locally because `localhost` is an authorized domain by default. If you use `127.0.0.1` and Google sign-in shows an "unauthorized domain" error, open the site at `http://localhost:5500` instead, or add `127.0.0.1` under authorized domains (see step 5).

---

## 2. Publish the Firestore security rules

Until you publish the rules, tracking pages show "temporarily unavailable".

1. Open the [Firebase console](https://console.firebase.google.com/) and select the **ash-swifts-bfaec** project.
2. Go to **Build > Firestore Database > Rules**.
3. Delete everything in the editor, then paste the full contents of `firestore.rules`.
4. Click **Publish**.

What the rules do:

- Anyone can read **one** shipment and its updates when they know the tracking number. Nobody but admins can list them.
- Only admins can create, update or delete shipments and updates.
- Signed-in customers can only read and write their own `users/{uid}` document and history.
- Nobody can write to `admins` from the website. A user can read only their own admin document.
- Live chat: a signed-in customer can read and write only their own conversation (`chats/{uid}`). Admins can read and answer all of them.

---

## 3. Test it

1. Go to `/admin/login.html` and log in with your admin account.
2. Click **Create shipment** (top right), fill in the form and save. A modal shows the new tracking number.
3. Click **View tracking page** to open it in a new tab.
4. Back in the admin, click **Manage shipment**, choose a hub chip for the location and click the highlighted (lemon) stage. The tracking tab updates live.
5. Sign up as a customer, track the number, then open **My Shipments**. The shipment is listed there.
6. As the customer, click the round chat button (bottom right), choose **Talk to our team** and send a message.
7. In the admin, open **Messages**. The conversation appears with an unread count. Reply, and the reply shows up in the customer's chat straight away. A red dot appears on the customer's chat button if the chat is closed.

---

## 4. Add another admin

Admins can't be created from the website. That is deliberate.

1. In the Firebase console, go to **Build > Authentication > Users**.
2. If the person does not have an account yet, click **Add user** and enter their email and a password. (They can also sign up on the website first.)
3. Find their row and copy the **User UID**.
4. Go to **Build > Firestore Database > Data**.
5. Open the `admins` collection and click **Add document**.
6. For **Document ID**, paste the UID.
7. Add a field: name `role`, type `string`, value `admin`. Click **Save**.

They can now log in at `/admin/login.html`. To remove an admin, delete their document from `admins`.

---

## 5. Push to GitHub

1. Create a free account at [github.com](https://github.com) and click **New repository**. Name it, for example, `bshswifts`, and leave "Add a README" unchecked.
2. In VS Code, open the terminal (**Terminal > New Terminal**) in the project folder and run:

```bash
git init
git add .
git commit -m "BSH Swifts website"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/bshswifts.git
git push -u origin main
```

Replace `YOUR-USERNAME` with your GitHub username. Your Firebase web config is meant to be public; access is protected by the security rules and authorized domains.

---

## 6. Deploy on Vercel

1. Sign in at [vercel.com](https://vercel.com) with your GitHub account.
2. Click **Add New > Project** and import the `bshswifts` repository.
3. Set:
   - **Framework Preset:** Other
   - **Build Command:** leave empty (no build step)
   - **Output Directory:** leave empty (the project root is served)
   - **Install Command:** leave empty
4. Click **Deploy**. You get a URL like `https://bshswifts.vercel.app`.

Every push to `main` redeploys automatically. `vercel.json` adds basic security headers, caches the assets folder, and keeps `/admin` out of search engines.

### Custom domain

In Vercel, open the project, then **Settings > Domains > Add**, enter your domain, and follow the DNS instructions shown.

---

## 7. Authorize your domains in Firebase (required for login)

Firebase only allows sign-in from domains you list.

1. In the Firebase console, go to **Build > Authentication > Settings > Authorized domains**.
2. Click **Add domain** and add your Vercel domain, for example `bshswifts.vercel.app`.
3. Add your custom domain too, both `yourdomain.com` and `www.yourdomain.com`.

If you skip this, login (especially **Continue with Google**) fails on the live site with an "unauthorized domain" message.

---

## 8. Replace the placeholder domain (SEO)

The placeholder `https://www.example.com` must be replaced with your real domain (no trailing slash where it is used as a base) in these files:

| File | What to change |
| --- | --- |
| `js/config.js` | `SITE_URL` |
| `index.html` | canonical link, `og:url`, `og:image`, `twitter:image`, and `url` and `logo` in the JSON-LD block |
| `privacy.html` | canonical link |
| `terms.html` | canonical link |
| `robots.txt` | `Sitemap:` line |
| `sitemap.xml` | every `<loc>` entry |

Tip: in VS Code use **Edit > Replace in Files** (Cmd/Ctrl + Shift + H), search for `https://www.example.com` and replace all.

Also update the placeholder support email and phone:

- `js/config.js`: `supportEmail` and `supportPhone` (used across the site)
- `index.html`: `email` and `telephone` inside the JSON-LD block

After deploying, submit `https://yourdomain.com/sitemap.xml` in [Google Search Console](https://search.google.com/search-console).

---

## Notes

- **Tracking numbers** look like `BSH4829301756QZ`: BSH, 10 digits, 2 letters (never I or O). Searches ignore spaces and letter case.
- **No package photos:** shipments do not include a photo. The `shipmentImages` rules are kept only so that deleting a shipment also removes any photo saved by an earlier version.
- **Dates and times** are shown in each visitor's own time zone.
- **Help and chat button:** anyone can get instant answers or type a tracking number to see its status. To change the questions and answers, edit `js/help-content.js` (keep it in step with the FAQ on the homepage). Talking to the team requires an account, so every conversation belongs to a known customer. Conversations are stored in `chats/{uid}` with messages in `chats/{uid}/messages`. Mark a conversation resolved in the admin to move it out of the Open list; it reopens if the customer writes again. The chat is answered in the admin only; there are no email or push notifications, so check **Messages** during support hours.
- **Privacy and Terms** pages contain starter text only. Have them reviewed before launch.
