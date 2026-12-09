# Vaccination Dates

A small mobile web app for school nurses to keep track of **special vaccination cases** for each scheduled vaccination date, from the moment they hear about them until it's time to place the vaccine order.

> Built for my friend Hadar, a school nurse in Israel 🪿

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
- **Sync with Google Drive (optional).** Sign in with Google to keep the data in your own Google Drive, so it survives a lost phone and can be opened on a computer too. Only one device edits at a time (see below).

## Privacy

Data is stored on the device (in the browser's `localStorage`). If the user signs in with Google, it's also stored in **their own Google Drive**, in a hidden folder that only this app can access (the `drive.appdata` permission). The app can't see any other Drive files.

Nothing is stored on any server of the app's developer. This repository contains only the app's code, never student data.

## Files

| File | What it does |
|---|---|
| `index.html` | Page structure and dialogs |
| `style.css` | Styling |
| `app.js` | App logic: data, rendering, reminders |
| `sync.js` | Google Drive sync: sign-in, the editing pen, daily versions |
| `config.js` | The Google OAuth client ID (empty = no sync) |
| `sw.js` | Service worker: lets the app work offline. It uses a network-first strategy, so updates show up on the next load. |
| `manifest.json`, `icon.svg` | Let the app be installed to the home screen |

## Installing on a phone

- **iPhone:** open the URL in **Safari**, tap Share, then **Add to Home Screen**.
- **Android:** open the URL in **Chrome**, tap ⋮, then **Install app**.

On iPhone, always use the app from the home-screen icon. The home-screen app and Safari keep **separate** data. Also, home-screen apps are exempt from Safari's rule that deletes data of sites not visited for 7 days.

## How Google Drive sync works

- All data is saved as one file (`data.json`) in a hidden app folder in the user's Google Drive. Each device also keeps a local copy, so the app opens instantly and works offline.
- **Editing pen:** only one device can edit at a time. Other devices show the data in read-only mode, with a button to move editing to them. This avoids two devices overwriting each other's changes.
- The device holding the pen can **edit offline**. Its changes are sent when the connection returns. When online, it checks with Drive before every edit that it still holds the pen.
- **Device details:** the pen holder writes its name, device details and "last connected" time to Drive, updated every 2 minutes while the app is open. Each device can be given a name in the ⋯ menu (for example "work phone"). The rest is detected from the browser: model (Chrome on Android only), operating system and version, browser, and installed app or browser tab. Location is intentionally not collected: it would need a permission prompt and sending coordinates to an outside service.
- **Taking the pen** shows who holds it and when it last connected. If that was more than a few minutes ago, the app warns that it may have unsent offline changes.
- If the pen was taken anyway and the old holder comes back with unsent changes, it asks which version to keep. The other one is saved as a previous version, so nothing is lost.
- **Previous versions:** before the first change of each day, the current data is saved as a version. The app keeps the last 7 days plus one per week for 5 weeks, and they can be restored from the ⋯ menu.
- Google's access lasts one hour. When it expires, the cloud icon in the header says "לחצו לסנכרון" (tap to sync). One tap renews it, usually without a password.

### Testing sync without Google

Open the app with `?fakeDrive&device=A` and, in another tab, `?fakeDrive&device=B`. Both tabs share a simulated Drive inside the browser, so they behave like two devices.

## Setting up Google sign-in (once)

Do this with the developer's own Google account. It registers the app with Google: it holds no user data.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project.
2. Go to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**. This allows the app to use Drive at all.
3. Set up the **OAuth consent screen** (also called **Google Auth Platform**). This is the window users see when they sign in.
   - App name (for example *Vaccination Dates*) and a support email.
   - Audience: **External**.
   - Data access / scopes: add `https://www.googleapis.com/auth/drive.appdata` only. This limits the app to its own hidden folder.
   - While the app is in **Testing**, add each user's Gmail address under **Test users**. Only they can sign in.
4. Go to **Clients** (or **Credentials → Create credentials → OAuth client ID**), choose **Web application**, and add **Authorized JavaScript origins**:
   - your site, for example `https://<username>.github.io` (no path)
   - for local testing, for example `http://localhost:5500` (Live Server's port)

   Google only accepts sign-in requests from these addresses, so nobody can copy the app and pretend to be it.
5. Copy the **Client ID** into `config.js`.

**Testing vs. in production:** in Testing mode only test users can sign in, and Google may ask them to approve again every 7 days. To remove that, switch the consent screen to **In production**. For the `drive.appdata` permission this normally doesn't require Google's security review. Google changes these rules from time to time, so check the console when you get there.
