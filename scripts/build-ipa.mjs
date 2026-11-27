import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const archivePath = path.join(buildDir, 'LocalFaceStudio.xcarchive');
const payloadDir = path.join(buildDir, 'Payload');
const appDest = path.join(payloadDir, 'LocalFaceStudio.app');
const ipaPath = path.join(buildDir, 'LocalFaceStudio-unsigned.ipa');

execFileSync('npm', ['run', 'build:ios'], { cwd: rootDir, stdio: 'inherit' });

fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(payloadDir, { recursive: true });

execFileSync(
  'xcodebuild',
  [
    '-project',
    path.join(rootDir, 'ios', 'LocalFaceStudio.xcodeproj'),
    '-scheme',
    'LocalFaceStudio',
    '-configuration',
    'Release',
    '-sdk',
    'iphoneos',
    '-archivePath',
    archivePath,
    '-derivedDataPath',
    '/tmp/lfs-derived-device',
    'CODE_SIGNING_ALLOWED=NO',
    'CODE_SIGNING_REQUIRED=NO',
    'CODE_SIGNING_IDENTITY=',
    'archive',
  ],
  { cwd: rootDir, stdio: 'inherit' }
);

const archivedApp = path.join(archivePath, 'Products', 'Applications', 'LocalFaceStudio.app');
if (!fs.existsSync(archivedApp)) {
  console.error(`Error: archived app not found at ${archivedApp}`);
  process.exit(1);
}

execFileSync('ditto', [archivedApp, appDest], { stdio: 'inherit' });
execFileSync('zip', ['-qry', ipaPath, 'Payload'], { cwd: buildDir, stdio: 'inherit' });

const stat = fs.statSync(ipaPath);
console.log(`Packaged unsigned IPA: ${path.relative(rootDir, ipaPath)} (${stat.size} bytes)`);
