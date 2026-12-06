# 🃏 Family Rummy

A small 13-card Indian Rummy game for 2–6 players on phones and laptops. It runs on GitHub Pages and syncs through Firebase Realtime Database (free Spark plan). You don't need a server of your own.

| File | What it does |
|---|---|
| `index.html`, `style.css` | Page and styles. Cards are drawn with CSS and Unicode suits. |
| `rules.js` | Pure game logic: deck, groups, show check, turn engine. No DOM or network code. |
| `rules.test.js` | Unit tests for the rules (`node --test`). |
| `net.js` | Firebase: anonymous sign-in, rooms, presence, and the **host** that runs the game. |
| `app.js` | The user interface. |
| `firebase-config.js` | Your Firebase settings (you paste these in). |
| `database.rules.json` | Security rules. They keep each hand private. |

## How it works

- The room creator's browser is the **host**. It is the only place that holds the deck. It shuffles, deals, checks every move and show, and saves the state to Firebase, so a refreshed host tab picks the game back up.
- Other players only write *intents* (take from deck, throw 7♥, show with these groups) to `rooms/{code}/moves`. The host processes them in order.
- Each hand is stored at `rooms/{code}/hands/{uid}` and only that player can read it. Only the host can write hands or game state.
- Every device signs in anonymously, and Firebase remembers that device's uid. If a player reopens the same link, they get their seat and hand back.
- A room is deleted when the host taps **End room**, or by the next visitor once it has been idle for over an hour. (The host's open tab keeps the room alive.)

---

## One-time setup

### A. Firebase (about 10 minutes)

1. Go to **https://console.firebase.google.com** and sign in with your Google account.
2. Click **Create a project** (or **Add project**). Name it `family-rummy` and click **Continue**. Turn **Google Analytics** off, click **Create project**, then click **Continue**.
3. **Create the database.** In the left menu, open **Build → Realtime Database** and click **Create Database**.
   - Location: **Singapore (asia-southeast1)**. Click **Next**.
   - Choose **Start in locked mode** and click **Enable**.
4. **Paste the security rules.** Still in Realtime Database, open the **Rules** tab. Delete everything in the editor, paste the whole contents of `database.rules.json`, and click **Publish**.
5. **Turn on anonymous sign-in.** Open **Build → Authentication** and click **Get started**. On the **Sign-in method** tab, click **Anonymous**, switch **Enable** on, and click **Save**.
6. **Register the web app.** Click the ⚙ gear next to **Project Overview**, then **Project settings**. Under **Your apps**, click the **Web** icon `</>`.
   - App nickname: `rummy-web`. Leave **Firebase Hosting** unticked. Click **Register app**.
   - You'll see a `const firebaseConfig = { ... }` block. Copy its values into `firebase-config.js` in this folder, replacing the `PASTE…` placeholders. Click **Continue to console**.
   - Check that `databaseURL` is filled in. It looks like `https://family-rummy-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app`. If it's missing, copy it from the top of the **Realtime Database → Data** tab.
7. **Authorize your GitHub Pages domain.** Open **Authentication → Settings → Authorized domains** and click **Add domain**. Enter `YOUR-GITHUB-USERNAME.github.io` and click **Add**. (`localhost` is already listed.)

> The values in `firebase-config.js` are not secret. Every Firebase web app ships them to the browser, and the security rules protect the data.

### B. GitHub Pages

1. On **https://github.com**, click **+ → New repository**. Name it `rummy`, make it **Public**, and click **Create repository**.
2. Push this folder from a terminal opened inside it:
   ```sh
   git init
   git add .
   git commit -m "Family Rummy"
   git branch -M main
   git remote add origin https://github.com/YOUR-GITHUB-USERNAME/rummy.git
   git push -u origin main
   ```
   If you'd rather not use a terminal, use **uploading an existing file** on the new repo page, drag in all the files, and click **Commit changes**.
3. In the repo, open **Settings → Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**. Set **Branch** to **main** and folder **/ (root)**, then click **Save**.
4. Wait 1–2 minutes and refresh the Pages settings. Your game is at **`https://YOUR-GITHUB-USERNAME.github.io/rummy/`**.

---

## Run locally

ES modules need a web server, so opening the file directly won't work.

```sh
npx serve .
```

Then open http://localhost:3000.

Run the rules tests with Node 18 or newer:

```sh
node --test
```

**Testing several players on one computer:** add `?player=2`, `?player=3` and so on to the address. Each number gets its own identity in the same browser, for example `http://localhost:3000/?player=2&room=ABCD`.

---

## How to play

1. Open the game and type your name. Your device remembers it.
2. The host taps **Create room**, then **Share on WhatsApp** (or **Copy link**) to send the invite.
3. Everyone else opens the link, types their name, and taps **Join**. Everyone can see who has joined.
4. The host chooses **Jokers ON/OFF** and taps **Start game**. Cards are dealt automatically, and a random player goes first. After that, turns follow the order people joined.
5. **The table fits on one screen with no scrolling.** It's designed for phones held upright. Player names are at the top; the deck, open card, SHOW slot and wild joker are in the middle; your hand is at the bottom, with **Sort**, **😀** and **☰** just above it.
6. **On your turn** (yellow "Your turn!" plus a buzz on Android phones), play with your finger or mouse:
   - **Take a card:** drag it from the **deck** or the **open card** into your hand, or just tap the pile.
   - **Throw:** drag a card onto the **open pile**. You can also tap a card, then tap the open pile. You can't throw back the card you just took from the open pile.
   - **Show:** drag your 14th card onto the **SHOW** slot. A declare board opens with four slots: **1st life** (must be a pure sequence), **2nd life** (any sequence), **Group 3** and **Group 4** (a set or sequence; they can stay empty if your lives are long). Your groups are already placed in order; drag cards between slots, then tap **Declare ✓**.
     - Valid: the round ends and everyone sees the winner's slots and all hands.
     - Not valid: only you see it, with the wrong slots outlined in red. Fix them and tap **Declare again**, or tap **Sorry, wrong show 🙈**.
     - **Sorry, wrong show** (available any time on the board) ends the round with no winner; everyone sees the attempt and all hands.
     - Dragged to SHOW by mistake? Tap **Back to game** before you declare.
7. **Arrange cards however you like**, all side by side. The game gives no hints while you play; it only checks when you declare.
   - Drag a card into another group, or onto **＋ New group** (it appears while you drag). Pairs like 5♣ 5♦ waiting for a third are fine.
   - Tap several cards and press **Group** to put them together.
   - **Sort** sorts your cards by suit.
   - A card you just drew shows up in the blue **New** group.
   - **😀** sends a reaction (😂 Haha!, 😜 Too slow!, 🏆 I win!…) that pops up over your name for everyone.
   - **☰** has Invite, Leave and End room.
8. The host taps **Start next round** to deal again. Anyone who joined in the meantime is dealt in.

### Rules used

- 13 cards each. One deck for 2 players; two decks for 3–6 players.
- One open card starts the open pile. If the closed deck runs out, the open pile is reshuffled into it, except its top card.
- **Jokers ON:** each deck adds 2 printed jokers, and a random face-up card sets the **wild joker** rank (marked ★). Every card of that rank, in any suit, is a joker. **Jokers OFF:** there are no wild cards.
- **Life (sequence):** 3 or more cards of the same suit in a row. Ace can be low (A-2-3) or high (Q-K-A), but K-A-2 doesn't count.
- **Pure life:** no joker is used as a substitute. A wild-rank card sitting in its natural place still counts as pure (4♥ 5♥ 6♥ when 5s are wild).
- **Set:** 3 or 4 cards of the same rank, all in different suits (two 7♥ from two decks don't count). Jokers may substitute.
- A group made only of jokers is valid filler, but it never counts as a life.
- **Valid show:** all 13 cards placed in the declare slots. 1st life must be a pure sequence, 2nd life any sequence, and groups 3–4 valid sets or sequences. With jokers off, every sequence is pure anyway.
- There's no scoring and no drop. A wrong show simply ends the round.

## Troubleshooting

- **"Almost ready!" message:** `firebase-config.js` still has the placeholders.
- **"Waiting for host…":** the host's tab is closed or offline. Moves wait in the queue and are processed when the host is back.
- **"Reconnecting…":** this device lost its connection. It resumes on its own.
- **Stuck after a Firebase change:** check that the rules from `database.rules.json` were **published** and that **Anonymous** sign-in is enabled.
- **Keep the host tab open:** the host's laptop tab runs the game. If it's closed, nobody can move until it's opened again (same browser, same link).
