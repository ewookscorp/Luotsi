// The first patch's arrays, the module's (CARAMEL_DUMP) against caramel.py's (bench.py): node probe.mjs <ours> <theirs>.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [ours, theirs] = process.argv.slice(2);
const f32 = (p) => { const b = readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
for (const name of ['rope', 'text_emb', 'lm_h', 'res_h', 'mu', 'flow0', 'pred0']) {
  if (!existsSync(join(ours, `${name}.f32`)) || !existsSync(join(theirs, `${name}.f32`))) { console.log(`${name}: missing`); continue; }
  const a = f32(join(ours, `${name}.f32`)), r = f32(join(theirs, `${name}.f32`));
  let err = 0, ref = 0, same = 0;
  for (let i = 0; i < Math.min(a.length, r.length); i++) { err += (a[i] - r[i]) ** 2; ref += r[i] ** 2; if (a[i] === r[i]) same++; }
  console.log(`${name}: ${a.length}/${r.length} values, relative error ${Math.sqrt(err / (ref || 1)).toExponential(2)}, identical ${(100 * same / r.length).toFixed(1)}%`);
}
