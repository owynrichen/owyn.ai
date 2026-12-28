// How the shoulders and neck hold up while the arms move (docs/art/body-spec.md, section 18): the body joined to the head and
// posed as the page does it, over every gesture. Face mm. Geometry only.
//   npx tsx tools/body/shoulder.ts
import { fit } from '../wardrobe/fit.ts';
import { measure } from '../wardrobe/shoulder.ts';

const f = await fit();
for (const [name, m] of Object.entries(measure(f))) console.log(name.padEnd(14), JSON.stringify(m));
