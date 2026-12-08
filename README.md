# Vaccination Dates (מועדי חיסונים)

A small mobile web app for school nurses to keep track of **special vaccination cases** for each scheduled vaccination date, from the moment they hear about them until it's time to place the vaccine order.

> Built for my friend Hadar, a school nurse in Israel 💙

The interface is in Hebrew (right-to-left).

## Features

- **Vaccination dates as cards.** Each date has a school, a date, and an optional description. Cards are sorted from nearest to farthest and grouped by month.
- **Move a date.** Edit a card to change its date. Its special cases move with it.
- **Special cases per student.** Each case has the student's name, ID number, class, notes, and one or more vaccines. Every vaccine has a free-text name and a quantity.
- **Summary on closed cards.** A closed card shows all of its vaccines grouped by name with total quantities (for example `Polio × 2`), the total vaccine count, the number of students, and how many notes there are.
- **Reminders (optional).** For each date you can turn on a reminder X days before. The card shows when it's time to order, and a button adds the reminder to the phone's calendar as an `.ics` file. The phone's calendar is used because a web app can't show notifications while it's closed unless it has a server.
- **Red highlight (optional).** A card turns red X days before its date, so it stands out.
- **Handled / archive.** Mark a date as handled to move it to the archive. The archive holds handled dates and past dates, and you see it with the "הצג ארכיון" checkbox.
- **Search** by school, student name, or ID number.
- **Works offline** and can be installed to the home screen.

## Privacy

All data is stored **only on the phone** (in the browser's `localStorage`). This repository contains only the app's code, never student data. The optional backup goes to a Google Sheet in the user's own Google account.

## Files

| File | What it does |
|---|---|
| `index.html` | Page structure and dialogs |
| `style.css` | Styling |
| `app.js` | All app logic: data, rendering, reminders, backup |
| `sw.js` | Service worker: lets the app work offline. It uses a network-first strategy, so updates show up on the next load. |
| `manifest.json`, `icon.svg` | Let the app be installed to the home screen |
| `google-sheets-backup.gs` | Google Apps Script used for the optional Sheets backup |

## Publishing with GitHub Pages

1. Push this folder to a **public** repository. Free GitHub Pages only works on public repositories, and only code is published here, never data.
2. Go to **Settings → Pages**. Under **Source** choose **Deploy from a branch**, then pick **main** and **/ (root)**, and click **Save**.
3. After a minute or two the app is live at `https://<username>.github.io/<repo>/`. HTTPS is required for offline support and for installing to the home screen.

## Installing on a phone

- **iPhone:** open the URL in **Safari**, tap Share, then **Add to Home Screen**.
- **Android:** open the URL in **Chrome**, tap ⋮, then **Install app**.

On iPhone, always use the app from the home-screen icon. The home-screen app and Safari keep **separate** data. Also, home-screen apps are exempt from Safari's rule that deletes data of sites not visited for 7 days.

## Optional: automatic backup to Google Sheets

Set this up once, from a computer.

1. Create a new Google Sheet in the user's account.
2. In the sheet, open **Extensions → Apps Script**. Delete the existing code, paste the contents of `google-sheets-backup.gs`, and save.
3. Go to **Project Settings → Script Properties → Add script property**. Name it `SECRET` and set its value to a long random string. Anyone who knows the script URL can call it, so this key is what keeps the data private.
4. Click **Deploy → New deployment**, choose the type **Web app**, and set:
   - **Execute as:** Me
   - **Who has access:** Anyone

   "Anyone" lets the phone reach the script without signing in. The secret key protects the data.
5. Approve the permissions. Google warns that the app is unverified, because it's a private script: click **Advanced → Go to … → Allow**.
6. Copy the **Web app URL** (it ends in `/exec`).
7. In the app, tap **⋯**, paste the URL and the secret key, and tap **שמירה וגיבוי עכשיו** (save and back up now).

From then on, every change is sent to the sheet a few seconds after it's made. If the phone is offline, the backup is sent when the connection returns.

**After changing the script code**, go to **Deploy → Manage deployments → ✏️ → Version: New version**. Otherwise Google keeps running the old version.

## Running locally

Open the folder in VS Code and start it with the **Live Server** extension (Go Live). The app needs a server, because opening `index.html` directly as a file blocks storage and the service worker.
