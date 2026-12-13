# Cubolino online
1. Install Node 18+. 2. `node server.js` (set PORT if needed). 3. Open http://localhost:3000
Create a game, then send the page link (it ends in #CODE) to your opponent, or let them join from the open-games list.
Or choose "Play vs computer" in the lobby (Easy, Normal or Hard; no turn timer in these games).
No npm packages needed (three.js loads from a CDN, so the browser needs internet). Games live in server memory.
Files: server.js (rules, lobby, networking), bot.js (computer opponent, runs in a worker thread), public/index.html (client).
Computer levels: Easy = half random, half best single action. Normal = best result of its own turn.
Hard = best turn assuming your best reply, exact on the last round, simulated placement.
