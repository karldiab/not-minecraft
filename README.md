# Blockhaven

A multiplayer voxel sandbox that runs in the browser. Built for KARAA-10.

- **Seed-phrase worlds**: any phrase makes a deterministic world (plains, forests, deserts, tundra, mountains, oceans, caves, ores).
- **Multiplayer**: everyone who joins the same seed phrase shares one world over WebSockets (block edits, players, mobs, chat).
- **Survival**: dig with tool speeds and tiers, craft (wood → stone → iron → crystal tools), eat, fall damage, regen.
- **Monsters**: Glooms, Skitters and Brutes come out at night and live in caves; Puffs are passive and give meat. Server-side AI.
- **Day/night**, lanterns, ambient occlusion, cave darkness, particles, synthesized sound.

No dependencies: plain Node (server + hand-written WebSocket) and raw WebGL2 (client). All art is generated in code.

```
npm start          # PORT=8080, optional DATA_DIR to persist world edits
npm test           # server smoke test (two players, sync, mobs, persistence)
```

Controls: WASD, Space, Shift sprint, mouse; left click dig/attack, right click place/eat; E inventory & crafting; T chat; F fly; F3 debug.
