import fs from 'node:fs';
import path from 'node:path';

for (const dir of ['public/audio/words', 'public/audio/sentences']) {
  fs.mkdirSync(dir, { recursive: true });
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mp3'))
    .map((f) => path.basename(f, '.mp3').toLowerCase());
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(files));
}

const grade1Src = 'data/voices/grade1';
const grade1Dest = 'public/voices/grade1';
fs.mkdirSync(grade1Dest, { recursive: true });

const grade1Files = [];
if (fs.existsSync(grade1Src)) {
  for (const file of fs.readdirSync(grade1Src)) {
    if (!file.toLowerCase().endsWith('.mp3')) continue;
    const srcPath = path.join(grade1Src, file);
    const destPath = path.join(grade1Dest, file);
    const srcStat = fs.statSync(srcPath);
    if (!srcStat.isFile()) continue;

    let shouldCopy = true;
    if (fs.existsSync(destPath)) {
      const destStat = fs.statSync(destPath);
      if (destStat.size === srcStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
        shouldCopy = false;
      }
    }
    if (shouldCopy) {
      fs.copyFileSync(srcPath, destPath);
    }
    grade1Files.push(file);
  }
}

fs.writeFileSync(path.join(grade1Dest, 'manifest.json'), JSON.stringify(grade1Files));
