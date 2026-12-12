import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStore } from '../src/workbench.mjs';
import { demoActions } from '../src/demo.mjs';
import { createServer } from '../src/server.mjs';
import { legacyFixture } from '../tests/fixtures/legacy.mjs';
import { convertLegacy } from '../src/legacy-migration.mjs';
const workspace = await mkdtemp(join(tmpdir(), 'role-trail-ui-')),
  store = new LocalStore(workspace);
let s = await store.read();
for (const a of demoActions()) s = await store.update(s.revision, a);
// A real migration transfers the content-addressed bytes before restoring its manifest.
for (const { hash, bytes } of convertLegacy(legacyFixture(), {}).artifacts) {
  if ((await store.putArtifact(bytes)) !== hash)
    throw Error('Synthetic migration artifact mismatch');
}
const server = createServer({ store });
server.listen(4319, '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    server.close();
    server.closeAllConnections();
    await rm(workspace, { recursive: true, force: true });
    process.exit(0);
  });
