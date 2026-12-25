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

function syncVoiceDir(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });

  const mp3Files = [];
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      syncVoiceDir(srcPath, destPath);
      continue;
    }

    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mp3')) continue;

    const srcStat = fs.statSync(srcPath);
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
    mp3Files.push(entry.name);
  }

  if (mp3Files.length > 0) {
    mp3Files.sort((a, b) => a.localeCompare(b));
    fs.writeFileSync(path.join(destDir, 'manifest.json'), JSON.stringify(mp3Files));
  }
}

function collectRelativeMp3s(rootDir, currentDir = rootDir) {
  if (!fs.existsSync(currentDir)) return [];
  const results = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRelativeMp3s(rootDir, fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mp3')) {
      results.push(path.relative(rootDir, fullPath).split(path.sep).join('/'));
    }
  }
  return results;
}

syncVoiceDir('data/voices', 'public/voices');

const grade1Dest = 'public/voices/grade1';
fs.mkdirSync(grade1Dest, { recursive: true });
const grade1Manifest = collectRelativeMp3s(grade1Dest);
fs.writeFileSync(path.join(grade1Dest, 'manifest.json'), JSON.stringify(grade1Manifest));
