// Rebuild the browser-ready catalog and a portable, fully embedded copy.
// Existing recordings need only Node. Capture/render are optional.
import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { films } from './book.mjs';

const template = await readFile('index.html', 'utf8');
const marker = /<script id="catalog" type="application\/json">([\s\S]*?)<\/script>/;
const previous = new Map(JSON.parse(template.match(marker)[1]).map(item => [item.id, item]));
const catalog = [];
const inline = [];
const asset = async (file, type) => 'data:image/' + type + ';base64,' + await readFile(file, 'base64');

for (const film of films.toSorted((a, b) => a.category - b.category || a.id - b.id)) {
  const { label, id } = film;
  const gif = 'gif/' + label + '.gif';
  const image = await readFile(gif);
  const sha256 = createHash('sha256').update(image).digest('hex');
  // Ignore stale build artifacts after switching branches or restoring a GIF.
  const old = previous.get(id);
  const rendered = await readFile('build/' + label + '.json', 'utf8').then(JSON.parse, err => {
    if (err.code !== 'ENOENT') throw err;
  });
  const fresh = rendered?.sha256 === sha256;
  const record = fresh ? rendered : old;
  if (record?.sha256 !== sha256) throw new Error('Missing timing data for ' + gif);
  const { steps, start, duration, frames, bytes } = record;
  if (!steps.length || steps.length !== start.length || start[0] !== 0 ||
      start.some((time, i) => time >= duration || (i > 0 && time <= start[i - 1]))) {
    throw new Error('Invalid step timing for ' + gif);
  }
  const stills = steps.map((_, i) => 'stills/' + label + '/' + i + '.webp');
  if (fresh) {
    await mkdir('stills/' + label, { recursive: true });
    for (const path of stills) await copyFile('build/' + path, path);
  }
  const item = { ...film, steps, start, duration, frames, bytes, sha256, gif, stills };
  catalog.push(item);
  inline.push({ ...item, gif: 'data:image/gif;base64,' + image.toString('base64'),
    stills: await Promise.all(stills.map(path => asset(path, 'webp'))) });
}
function gallery(items) {
  const rows = items.map(item => JSON.stringify(item).replaceAll('<', '\\u003c'));
  return template.replace(marker, () =>
    '<script id="catalog" type="application/json">\n[\n' + rows.join(',\n') + '\n]\n</script>');
}

await mkdir('build', { recursive: true });
const icon = '../../public/supera-mark.png';
const output = 'build/SuperA-功能演示.html';
await writeFile(output, gallery(inline).replaceAll(icon, await asset(icon, 'png')));
const updated = gallery(catalog);
if (updated !== template) await writeFile('index.html', updated);
console.log(output, catalog.length, 'demos');

// Publish only reviewed static assets. Keep editable sources and local captures out.
const site = 'build/pages';
await rm(site, { recursive: true, force: true });
await mkdir(site + '/gif', { recursive: true });
await writeFile(site + '/index.html', updated.replaceAll(icon, 'supera-mark.png'));
await copyFile(icon, site + '/supera-mark.png');
await mkdir(site + '/film', { recursive: true });
for (const file of ['index.html', 'poster.jpg', 'supera.mp4']) {
  await copyFile('../tour/' + file, site + '/film/' + file);
}
await writeFile(site + '/.nojekyll', '');
for (const item of catalog) {
  await mkdir(site + '/stills/' + item.label, { recursive: true });
  for (const file of [item.gif, ...item.stills]) await copyFile(file, site + '/' + file);
}
