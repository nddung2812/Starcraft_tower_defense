# Third-party art

Everything listed here is CC0 1.0 (public domain): free for commercial use, no credit required.
The credits are kept anyway so each file can be traced back to its source. The licence was read
from each source page on 11 Nov 2026. Add a row whenever a new file is dropped in.

## Rock models (`assets/models/rocks/`)

All by Quaternius, downloaded unmodified from Poly Pizza. The game uses only their shape; colour
and surface detail come from `src/scenery.js`.

| File | Source model | Page |
|---|---|---|
| `boulder-1.glb` | Rock Large | https://poly.pizza/m/54jZKTAt5p |
| `boulder-2.glb` | Rock Large | https://poly.pizza/m/li0YBlBEMz |
| `boulder-3.glb` | Rock | https://poly.pizza/m/34W5ymEePk |
| `boulder-4.glb` | Rock | https://poly.pizza/m/b7gRkv0cEa |
| `spire-1.glb` | Rock Large | https://poly.pizza/m/d2VWOdthtR |
| `spire-2.glb` | Rock | https://poly.pizza/m/R2UjZAX3By |

## Unit models (`assets/models/`)

All base models are by Quaternius, from Poly Pizza. Most colours are replaced in the game
(`tint` in `MODEL_FILES`); the customized walker has its palette baked into the file.

| File | Source model | Page | Changes to the file |
|---|---|---|---|
| `soldier.glb` | Character Soldier | https://poly.pizza/m/PpLF4rt4ah | Kept three of its guns and five animation clips; welded and quantized. Used by the Lineguard, Scorcher, Deadeye and Mender. |
| `hero.glb` | Astronaut (Ultimate Modular Men Pack) | https://poly.pizza/m/3hC2i0CTuO | Kept eight animation clips; pruned, welded, resampled and quantized. Colours are set in the game. CC0 read from the page on 18 Nov 2026. |
| `tank.glb` | Tank | https://poly.pizza/m/jWS1CLA0RO | Kept the forward track animation; welded and quantized. |
| `goliath.glb` | Mech (Finn the Frog chassis) | https://poly.pizza/m/o3Ps8z8ByP | Removed animal pilot; added armoured cockpit, emissive visor, vents, antenna and cannon sleeves. Recoloured the atlas steel-blue/graphite, welded geometry, retained Idle/Walk/Shoot_Big/Death clips. CC0 verified 14 Nov 2026. |
| `falcon.glb` | Spaceship | https://poly.pizza/m/PQzePrvBCD | None. |

## Swarm models (`assets/models/`)

No longer loaded since 30 Dec 2026: every enemy is an original sculpture in `src/brood.js`.
All by Quaternius, downloaded unmodified from Poly Pizza; CC0 read from each page on 17 Nov 2026.
The files keep their original colours: the swarm's palette and glowing eyes are painted on in the
game (`tint` and `glow` in `MODEL_FILES`), which is how one file serves more than one creature.

| File | Source model | Page | Used for |
|---|---|---|---|
| `needler.glb` | Spider | https://poly.pizza/m/yRYJiAJyiM | Needler; in bone white, the Hollow Queen boss. |
| `behemoth.glb` | Triceratops | https://poly.pizza/m/IGvrUqGrRM | Behemoth. |
| `warden.glb` | Stegosaurus | https://poly.pizza/m/eFcNbOlpvl | Rift Warden boss. |
| `tyrant.glb` | T-Rex | https://poly.pizza/m/UYtneO5FpF | The Breacher and the World Eater bosses. |

## Environment textures (`assets/textures/<environment>-<layer>-v1.webp` and `-n-v1.jpg`)

From Poly Haven, CC0 (https://polyhaven.com/license), downloaded 30 Dec 2026. Each `.webp` is the colour
map; each `-n` file packs the normal map (red, green) with the roughness map (blue). Resized and recompressed.

| Files | Source texture | Author | Page |
|---|---|---|---|
| `highland-ground` | Dry Ground Rocks | Rob Tuytel | https://polyhaven.com/a/dry_ground_rocks |
| `highland-cliff` | Rock Face 03 | Dario Barresi, Rico Cilliers | https://polyhaven.com/a/rock_face_03 |
| `highland-top` | Aerial Rocks 04 | Rob Tuytel | https://polyhaven.com/a/aerial_rocks_04 |
| `redrock-ground` | Red Mud Stones | Rob Tuytel | https://polyhaven.com/a/red_mud_stones |
| `redrock-cliff` | Cliff Side | James Ray Cock, Jenelle van Heerden, Dario Barresi | https://polyhaven.com/a/cliff_side |
| `redrock-top` | Cracked Red Ground | Amal Kumar | https://polyhaven.com/a/cracked_red_ground |
| `frost-ground` | Snow Field Aerial | Rob Tuytel | https://polyhaven.com/a/snow_field_aerial |
| `frost-cliff` | Rock Boulder Dry | Dimitrios Savva, Rico Cilliers | https://polyhaven.com/a/rock_boulder_dry |
| `frost-top` | Snow 02 | Rob Tuytel | https://polyhaven.com/a/snow_02 |
| `ember-ground` | Rock Ground | Rob Tuytel | https://polyhaven.com/a/rock_ground |
| `ember-cliff` | Dark Rock | Amal Kumar | https://polyhaven.com/a/dark_rock |
| `ember-top` | Burned Ground 01 | Rob Tuytel | https://polyhaven.com/a/burned_ground_01 |
| `blight-ground` | Coast Sand Rocks 02 | Rob Tuytel | https://polyhaven.com/a/coast_sand_rocks_02 |
| `blight-cliff` | Lichen Rock | Rico Cilliers | https://polyhaven.com/a/lichen_rock |
| `blight-top` | Mossy Rock | Rob Tuytel | https://polyhaven.com/a/mossy_rock |
| `dunes-ground` | Gravelly Sand | Dario Barresi | https://polyhaven.com/a/gravelly_sand |
| `dunes-cliff` | Worn Rock Natural 01 | Rob Tuytel, Dimitrios Savva | https://polyhaven.com/a/worn_rock_natural_01 |
| `dunes-top` | Aerial Beach 01 | Rob Tuytel | https://polyhaven.com/a/aerial_beach_01 |

## Older textures (`assets/textures/`)

No longer loaded by the game since the environments above replaced them.


From Poly Haven (https://polyhaven.com/license). Colour maps only, recompressed as JPEG.

| File | Source texture | Author | Size | Page |
|---|---|---|---|---|
| `ground.jpg` | Dry Ground Rocks | Rob Tuytel | 1024 px | https://polyhaven.com/a/dry_ground_rocks |
| `cliff.jpg` | Rock Face 03 | Dario Barresi, Rico Cilliers | 512 px | https://polyhaven.com/a/rock_face_03 |
| `slope.jpg` | Aerial Rocks 04 | Rob Tuytel | 512 px | https://polyhaven.com/a/aerial_rocks_04 |
