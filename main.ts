// Apex Foundry — make.fun entry program (Node 22, standard library only).
//
// Hands the game in: copies this directory's game/ and screenshots/ into the
// output directory and writes /output/dossier.json with the vendored make.fun
// library, exactly as the kit's starter does. The program is deterministic:
// the same files in, the same bytes out, every run.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The output directory itself is never removed (on the grader it is a bind
// mount): only its previous contents are cleared, child by child.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Clear the previous contents of the output directory, never the directory.
mkdirSync(out, { recursive: true });
for (const entry of readdirSync(out)) {
  rmSync(join(out, entry), { recursive: true, force: true });
}

cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps, as the kit's gate states them.
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const shotCount = existsSync(join(out, 'screenshots')) ? readdirSync(join(out, 'screenshots')).length : 0;
  console.log(`apex-foundry: wrote ${out}/dossier.json (${dossier.length} bytes, ${shotCount} screenshots)`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`apex-foundry: dossier refused: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
