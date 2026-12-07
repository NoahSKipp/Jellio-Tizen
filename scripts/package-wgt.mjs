#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(rootDir, 'Jellio.wgt');

const INCLUDE_PATHS = [
  'config.xml',
  'index.html',
  'icon.png',
  'assets',
  'css',
  'src',
];

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function validateRequiredFiles() {
  for (const rel of INCLUDE_PATHS) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required package entry: ${rel}`);
    }
  }
}

function buildWithTizenCli() {
  console.log('[package-wgt] Found `tizen` CLI - building signed Tizen widget...');
  execFileSync('tizen', ['package', '-t', 'wgt', '--', rootDir], {
    cwd: rootDir,
    stdio: 'inherit',
  });
}

function buildUnsignedWgtWithPython() {
  const pyScript = `
import os, sys, zipfile

root = sys.argv[1]
out_path = sys.argv[2]
entries = sys.argv[3:]

with zipfile.ZipFile(out_path, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for rel in entries:
        full = os.path.join(root, rel)
        if os.path.isfile(full):
            zf.write(full, rel)
        elif os.path.isdir(full):
            for dirpath, dirnames, filenames in os.walk(full):
                dirnames.sort()
                filenames.sort()
                for fn in filenames:
                    if fn.startswith('.'):
                        continue
                    fp = os.path.join(dirpath, fn)
                    arc = os.path.relpath(fp, root).replace(os.sep, '/')
                    zf.write(fp, arc)
`;
  if (fs.existsSync(outFile)) {
    fs.unlinkSync(outFile);
  }
  execFileSync('python3', ['-c', pyScript, rootDir, outFile, ...INCLUDE_PATHS], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  const stat = fs.statSync(outFile);
  console.log(`[package-wgt] Built unsigned Tizen widget archive: ${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
}

validateRequiredFiles();
if (commandExists('tizen')) {
  buildWithTizenCli();
} else if (commandExists('python3')) {
  buildUnsignedWgtWithPython();
} else {
  throw new Error('Neither `tizen` CLI nor `python3` was found to build Jellio.wgt');
}
