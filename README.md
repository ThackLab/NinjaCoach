# Ninja Coach

A chess coach for your chess.com games. Give it your chess.com username and it does the rest:

- **It keeps your last 20 games** of the kind you choose (all together, or just rapid, blitz, bullet or daily; or 50, 100, 200 or all of them), checks for new ones each time you open the app, and lets older ones drop off.
- **It reviews each one with Stockfish 18** on your phone, in the background, newest first: a **quick review** that checks every move fast, then checks the key moments again more deeply (brilliant, great, mistakes, misses, blunders and the position after each), so those come out as they would in a slow review. Several engines share each game, each working through its own stretch of moves, and the deeper look spends its time where it counts (an extra line only where the coach shows you other ideas): a game takes about half as long as it used to, and Settings shows how long one takes on your phone. A **deep analysis** of a whole game runs only when you ask for it (a game's Summary tab). A row of 20 squares on the coach screen fills in with W, D or L as each game is done. Every position is saved as it's checked, so an interrupted review picks up where it stopped. In the Android app it **keeps going with the phone locked** (a notification shows it working; allow it to run in the background when it asks, and on a Samsung set Battery to Unrestricted for the app).
- **Each move gets a classification:** Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss or Blunder (chess.com's expected-points thresholds). Each player also gets an accuracy score (the lichess formula) and a game rating estimate.
- **The coach's word:** a few straight-talking sentences at the top of the coach screen on how your last 20 games (or whichever games you've picked) are going: results and rating, the best thing about your play, what's costing you most and the one thing to do about it. Tap **Hear it** and the coach says it.
- **It debriefs your latest game** like a coach would: how it ended, your best moment and where the game turned. Then each key moment becomes a hands-on workshop:
  - **Watch:** step through what happened, the better move and a couple of other tries, one tap per move, with a caption for each ("their knight forks the king and rook").
  - **Your turn:** you play the better line yourself and the coach plays the replies.
  - **Tinker:** try any move; the engine answers and tells you what it does.
- **Play with Sensei:** a game against a coach who plays just above your level (starting from your chess.com rating, up when you win, down when you lose) and talks you through it: what he thinks of every move you make and why, what each of his moves does, a warning when a piece of yours is loose, a hint when you ask, and after a mistake he waits so you can take it back. When it's over, the game gets the full review. Games against Sensei are kept out of your chess.com stats.
- **Analysed games are kept for good.** Every game the coach has reviewed stays reviewed, whatever happens to the 20/50/100 window, each with a **fingerprint**: the SHA-256 of where it was played, the players, the result and every move. The **master sheet** (Games → Master sheet) lists them all, and the Android app keeps it up to date as a spreadsheet in `Downloads/Ninja Coach/ninja-coach-master-sheet.csv`; anywhere else, save a copy from that screen.
- **Opening explorer:** your openings move by move from your own games, as White or Black, on one screen with no scrolling. The board fills the width (it sizes itself to fit, whatever the Board size setting). Under it: the moves so far (tap one, or **Start**, to go back there; **Back** steps back one), a card saying whose move it is ("Your move" or "Their move", with that side's king), how many games got here, how many you won and your accuracy in them, and a line from the coach on what it means ("You usually play bishop to f4, and won 2 of 5. Stockfish agrees (the green arrow)."; "You struggle after pawn to c5: won 0 of 3."). Then **your choices** (or theirs): every move played here as a big button, in words with its piece in that side's colour ("Knight to c6"), its win rate as a number and a bar, "Won 3 of 4" and your accuracy in those games, Stockfish's pick tagged (and shown even if you've never played it), and a warning when the reviews keep flagging it. Tap a move to play it. **Highlights** lists the lines that are going well and badly, by win rate, and the moves that cost you ("You've won 0 of 3 when they play it"); tap one to go there. Your own moves are listed only when the reviews say they lost something, not just because you lost those games later. Lines go by move order, so the numbers add up and match the Stats screen. Swipe the board or use the arrow keys to step back and forward, and open the games that got to any position from the bottom of the list.
- **Board size:** boards are full width to start, on every screen, and every screen still fits a phone without scrolling. Settings → Board size (50 to 100%) makes them smaller if you want more room for the notes and moves. Anyone on the old 75% default is moved up to full size.
- **Check the numbers:** tap Results on the coach screen for the exact games they come from (opponent, result, kind and date), to compare with your chess.com history.
- **Go over each game: only the moves you can improve.** Tap a game (or Debrief) and step through it with ◀ ▶ (or swipe). The coach picks out your biggest slips (your costliest misses, mistakes and blunders, five at most) and gives each one two cards: **your move**, on the board with its badge and what it allowed, then the board goes back and shows **what you should have played**, always named ("You should have played Bc4…"), and why it works. Every tap is instant: the board jumps straight to the position, nothing slides or plays out on its own, and Back is just as quick. The notes are in plain, concrete words ("your knight on e3 can be taken by their bishop on c1", "you're a rook up"), and the wording varies so the same phrase doesn't come up card after card. Tap the speaker to have the notes read aloud (Michael, from the open Kokoro model, running on the phone; downloaded once, about 90 MB, then offline). Lessons (Teach me, Practice) step the same way: each step shows its position straight away.
- **Moments:** every brilliant move, great move, blunder, mistake and missed win across all your games, in one list. Tap one to go straight to that position with **Show me**.
- **Mate drill:** every forced mate you missed (up to mate in 5), or got to the long way round, becomes a puzzle. You get a few a day. Try it first, with hints if you want them; the engine plays their best defence. Then the coach walks you through how you could have seen it: count the king's squares, try every check, follow each forcing move and its reply, and see why the final position is mate. Miss one and it comes back tomorrow until you get it.
- **Stats** for your last 20 games (or 50, 100, 200 or all time), the kind chess.com keeps behind its paywall:
  - **results:** win rate (games won out of games played, the same everywhere in the app) and W/D/L by colour, time control, opponent strength (higher, similar, lower rated), time of day, day of the week and game length; your best win and toughest loss; streaks;
  - **how games end:** wins, losses and draws by checkmate, resignation, time, repetition and so on;
  - **rating:** your chess.com rating for each time control, with change, peak and low;
  - **accuracy and game rating:** average against your opponents, best and worst game, in wins, draws and losses, centipawn loss, and the trend game by game;
  - **move quality:** brilliant to blunder per game, next to your opponents';
  - **by phase and by piece:** accuracy in the opening, middlegame and endgame, where your points go, and how well you play each piece;
  - **time:** seconds per move (and per phase), time left at the end, games lost on time, mistakes made in time trouble, your longest think;
  - **tactics:** brilliant and great moves, missed wins, missed mates, blunders, mistakes and inaccuracies a game, winning positions won and lost positions saved;
  - **your first moves** ("1.e4 e5") as White and as Black with win rate and accuracy, the same games as the explorer's rows (tap a row to open the explorer there with the games it counts listed, so you can check every one), **castling** (how often, which side, how early, score with and without) and **style** (checks and captures a game, early queen moves, promotions);
  - **the mistakes that keep coming back.**
- **Every mistake is taught step by step on the board.** Once you've answered a practice position (or tap _Teach me_ on a mistake in a game review), the coach walks you through it: what your move allowed (the piece it left hanging, the threat it ignored, the fork it walked into), why the better move works (who attacks and who guards what, with arrows on the board, the threat it makes and what it stops), how it plays out move by move, then your turn to find the follow-up yourself, and the rule to remember. Tap _Hear it_ on any step to have the coach say it.
- **Practice and the mate drill use the same games** as everything else (your last 20 by default), so they're about how you play now. Positions from older games are kept and come back if you pick more games.
- **What it says a move wins is what Stockfish's line actually wins.** A capture is only called free, or winning material, if the piece stays won once the engine's line is played out. If it's won straight back (or walks into mate), the coach says so instead, e.g. in practice: "Your opponent answers Kxc2, taking your knight, but you win a bishop back: 10. Kxc2 g5 11. Qe5 Rc8 12. Nc3 Rxc4." The same check runs in reviews, lessons, the coach's notes and Sensei's comments.
- **One habit to work on:** the one that costs you the most over your last twelve games, whether it is coming up less often, and a link to practise it on positions from your own games.

Everything runs and stays on your device. The only thing it talks to is chess.com's public API, to fetch your games. An optional AI coach answers follow-up questions in plain English if you add your own Anthropic API key in Settings.

## Install

**Android:** download `ninjacoach.apk` from the [latest release](https://github.com/ThackLab/NinjaCoach/releases/latest) and open it. You may need to allow installs from your browser first.

**iPhone (or any computer):** open **https://thacklab.github.io/NinjaCoach/** in Safari, tap **Share**, then **Add to Home Screen**. It's the same app: it runs full screen from its own icon and works offline once loaded.

## Build it yourself

```sh
npm ci
node scripts/prepare.mjs   # copies the Stockfish engine into public/ and builds the piece CSS
npm run dev                # http://localhost:5173
npm test
npm run build              # static site in dist/
android/build-apk.sh       # dist/ wrapped as an Android app (needs the Android SDK)
```

A release is built automatically when the version in `package.json` changes on `main`.

## Credits

- [Stockfish 18](https://stockfishchess.org) (GPLv3), compiled to WebAssembly by [stockfish.js](https://github.com/nmrugg/stockfish.js)
- [chessground](https://github.com/lichess-org/chessground) (GPLv3) and [chess.js](https://github.com/jhlywa/chess.js) (BSD-2)
- lichess [opening names](https://github.com/lichess-org/chess-openings) (CC0)
- The coach's voice: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0, int8 ONNX build from [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx)) run with [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT), speech sounds from [espeak-ng](https://github.com/espeak-ng/espeak-ng) (GPLv3) via [phonemizer](https://github.com/xenova/phonemizer), text handling after [kokoro-js](https://github.com/hexgrad/kokoro)
- App icon from Microsoft's [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (MIT)

Ninja Coach is free software under the GPLv3 (see `LICENSE`). It is not affiliated with chess.com.
