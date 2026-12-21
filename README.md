# BRIA for macOS

The real Mac app for BRIA. It opens the same account as https://bria-b3fquh.freebuff.site, so the chats, files, pictures and memory are the same. Nothing is copied to the Mac and nothing is left behind.

It adds the things a web page cannot do: screen pictures, control of other apps, Mac settings, offline voice, menu-bar access and ring-in-the-background timers.

## What is inside

| Piece | File | What it does |
| --- | --- | --- |
| App shell | `src/main/main.js` | Menu bar app, menu, shortcuts, one copy only |
| Same account | `src/main/site.js` | Loads the live BRIA app, one separate sign-in store per account |
| Screenshots | `src/main/shot.js` | Whole screen, one window, or a picked area, plus the red "screen access" dot |
| Apps | `src/main/apps.js` | List, open and quit apps. Always asks first |
| Mac settings | `src/main/sysset.js` | Volume, brightness, appearance, Wi-Fi, Do Not Disturb, date and time |
| Voice | `src/main/voice.js` | Speaking with the Mac voice, listening with Whisper on this Mac |
| Timers | `src/main/reminders.js` | Timers, alarms and reminders that ring in the background |
| Panel | `src/panel/` | The small window from the menu bar |
| Bria's picture | `assets/faces/` | The approved portrait, used unchanged in the app panel and in About BRIA. The web app shows the same file in the main window |
| About | `src/main/about.js`, `src/panel/about.html` | The About BRIA window, with the update check |
| Updates | `src/main/updater.js` | Compares the app with the newest GitHub release and opens the DMG for this Mac |
| Page bridge | `src/preload/site.js` | Puts the picture into the chat, types the spoken words, watches for her answer |
| Agent room | `src/main/camelrun.js` | Durable sessions with the Claude Managed Agents API, on the server side only |

The web app is not changed by this app. The bridge only adds `window.briaNative` inside the app.

## What's new in 1.0.7

Bria has a new Christmas portrait. Her picture now shows in the app panel and in About BRIA. The BRIA app icon stays the same.

## Updates

The **About** part of the app panel and the **About BRIA** window check the newest release in `NadiaBella26/bria-mac` (a release with tag `vX.Y.Z`, not a draft).

- When a newer version exists, BRIA says that an update is ready and shows an **Update me** button. The button opens the newest release's DMG for this Mac chip in the browser: the arm64 DMG for Apple Silicon, or the plain DMG for Intel. Then open the file and drag BRIA to Applications.
- When there is no newer version, BRIA says **BRIA is up to date.**
- When the check cannot reach GitHub, BRIA says that it could not check for updates.

The same two calls, `checkUpdate()` and `openUpdate()`, are also on `window.briaNative` for the page.

## Install on a Mac

1. Open `BRIA-1.0.7.dmg`.
2. Drag **BRIA** into **Applications**.
3. Open **BRIA**.
4. macOS blocks an app that Apple has not checked. Do this one step:

   **System Settings → Privacy & Security → scroll down → "Open Anyway" → Touch ID or password.**

   Or, in Terminal:

   ```
   xattr -dr com.apple.quarantine /Applications/BRIA.app
   ```

   This warning is normal for an app that is not notarized by Apple. Notarization needs the paid Apple Developer Program (99 USD a year). There is no way around it for a free build. You only do this once.

5. Sign in with your BRIA account.

## First run permissions

The app asks when you first use a feature. Nothing is granted in secret.

| Feature | Permission | What you see |
| --- | --- | --- |
| Screen pictures | Screen Recording | macOS asks the first time. Then a red dot shows while access is on |
| Quit another app | Automation | "BRIA wants to control Preview" once per app |
| See and quit apps | Automation for System Events | Asked the first time BRIA lists apps |
| Brightness, Do Not Disturb | Accessibility | Asked the first time. Turn BRIA on in the list |
| Voice mode | Microphone | Asked the first time you start voice mode |
| Date and time, Wi-Fi | Admin password | The Mac shows its own password dialog. Type it there, never in chat |

Screen recording on macOS 15 and later may ask again from time to time. That is macOS, not BRIA.

## Voice without the internet

Listening uses Whisper, on this Mac. The first use downloads the model once (about 150 MB). After that, voice works offline. Speaking uses the Mac voice, which also works offline. Her answers still need the internet, because chats live on your account.

The microphone gives a soft voice a boost. The **Mic sensitivity** slider sets it from 1x to 5x, and the default is 2.7x. Auto gain control turns a whisper up and keeps a loud voice from clipping. The panel shows a live mic level, so you can see that a small voice is picked up. Use **Test the voice** in the panel to hear a short line.

Every answer is read once, in order, from the first sentence to the last. The Mac voice waits for the voice list, picks the best installed voice for the language, and keeps a queue, so a long answer is not cut off. Each piece gets one try and one retry. A piece that is still stuck after 10 seconds is skipped so the next sentence can play.

On each launch the app clears its page and service worker cache, so the newest BRIA web page loads without a reinstall. While the Mac voice speaks, the microphone is closed. The page microphone and the panel voice mode pause, then the panel listens again when the voice finishes.

## Several people, one Mac

Press **Accounts → Add**. Each name gets its own sign-in and its own chats. Two people can stay signed in at the same time.

## The page bridge

The app adds `window.briaNative` before the page scripts run. The chat calls:

| Call | Fields |
| --- | --- |
| `changeSystem(input)` | `setting` + `value`, or `setting` + `direction` (`"up"` / `"down"`) |
| `openApp(name)` | A name, or `{ name }` |
| `quitApp(name)` | A name, or `{ name }` |
| `screenshot()` | No argument, a mode, or `{ mode }` |

`setting` accepts `volume`, `brightness`, `mute`, `wifi`, `do not disturb`, `appearance`, `datetime`, `timezone`. `value` takes a number, `true` / `false`, `"on"` / `"off"`, `"dark"` / `"light"`, or a date and time.

Every call answers with `{ ok, message }`. `ok` is always a boolean. A refusal or a missing permission gives one short sentence, no code. The older names `takeScreenshot`, `kind`, `level`, `mode` and `on` still work.

## Durable agent room (server side)

`src/main/camelrun.js` runs in the main process only. It makes a cloud environment, an agent and a session, sends a message, and needs the agent's reply plus an idle end of turn with no error. A follow-up is the same call on the same session id.

The address is `https://run.camelai.com/anthropic`. It has **no `/v1`** at the end, because the SDK adds the path. The beta is `managed-agents-2026-04-01`.

The key comes from the environment, under `CAMELRUN_API_KEY`. It is never sent to the page, never printed and never stored in a result. `.env.example` declares it empty.

```
CAMELRUN_API_KEY=... npm run camelrun:check
```

The check makes a session, needs a reply to the first message, then sends a follow-up in the same session and needs a reply there too. It prints the session id and both stop reasons. It exits non-zero on the first failure.

## Build it yourself

Run this on a **Mac**. Apple's packaging tools do not exist on Windows or Linux.

```
npm install
npm run check
npm run dist:mac
```

The result is in `release/`. You can also run `npm start` to try it before packaging.

There is a GitHub Actions workflow in `.github/workflows/mac-release.yml` that builds the app on a free macOS runner and publishes the GitHub Release.

## Honest limits

- The app is **not notarized**. The one-step "Open Anyway" is needed once. A paid Apple account fixes this.
- **Updates are not automatic.** The **Update me** button opens the DMG download in the browser. You still open the file and drag BRIA to Applications. Each new build may ask for permissions again. The check uses the public GitHub releases API. The repository is public, so the app can read the release list.
- **Screen pictures** need Screen Recording. macOS gives no other way.
- **Brightness** changes in steps, not exact percent, because macOS has no free command for an exact level.
- **Do Not Disturb** depends on the Control Center menu of your macOS version. If the Mac says no, BRIA says so plainly.
- **Quitting another app** uses a normal quit request. An app with unsaved work still shows its own save dialog. BRIA checks for unsaved documents where the app allows it.
- Voice mode was built but **must be tried on a real Mac** with a real microphone.
