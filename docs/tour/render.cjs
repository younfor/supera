// SuperA · Flight lines. All frames are time-addressable using real SuperA UI captures.
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { studio } = require('./art.cjs');
const { loadRealAssets } = require('./workspace.cjs');
const scenes = require('./scenes.cjs');

const width = Number(process.env.WIDTH || 2560);
if (width % 32 || width < 320 || width > 7680) throw Error('Use an even 16:9 frame size (width divisible by 32)');
const fps = 60, seconds = 40;

async function main() {
  const assets = await loadRealAssets();
  const a = studio(width);
  const draw = scenes(a, assets);

  if (process.argv[2] === '--frame') {
    const t = Number(process.argv[3]);
    if (!(t >= 0 && t < seconds)) throw Error('Specify a timestamp from 0 to 39.999');
    draw(t);
    const outPath = process.argv[4] || 'frame.png';
    writeFileSync(outPath, outPath.endsWith('.jpg') ? a.canvas.toBuffer('image/jpeg', 94) : a.canvas.toBuffer('image/png'));
    return;
  }

  const output = resolve(process.argv[2] || join(__dirname, 'supera.mp4'));
  const scratch = mkdtempSync(join(tmpdir(), 'supera-film-'));
  try {
    const wav = join(scratch, 'music.wav');
    execFileSync(process.execPath, [join(__dirname, 'score.cjs'), wav]);
    const enc = spawn(process.env.FFMPEG || 'ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba',
      '-video_size', width + 'x' + a.canvas.height, '-framerate', String(fps), '-i', 'pipe:0', '-i', wav,
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', process.env.CRF || '20', '-g', '120',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
      '-metadata', 'title=SuperA — Native chat for every coding agent', '-metadata', 'artist=SuperA', output,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });
    const ready = once(enc, 'close');
    enc.stdin.on('error', (e) => { if (e.code !== 'EPIPE') throw e; });
    for (let f = 0; f < fps * seconds; f++) {
      if (enc.stdin.destroyed) break;
      draw(f / fps);
      if (!enc.stdin.write(a.canvas.data())) await once(enc.stdin, 'drain');
      if ((f + 1) % (fps * 2) === 0) console.log((f + 1) / fps + ' / ' + seconds + 's');
    }
    enc.stdin.end();
    if ((await ready)[0] !== 0) throw Error('Encoding failed');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
