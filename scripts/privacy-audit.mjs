import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const BANNED_DEP_PATTERNS = [
  /analytics/i,
  /telemetry/i,
  /crashlytics/i,
  /sentry/i,
  /bugsnag/i,
  /rollbar/i,
  /newrelic/i,
  /datadog/i,
  /mixpanel/i,
  /amplitude/i,
  /segment/i,
  /posthog/i,
  /firebase/i,
  /appcenter/i,
  /onesignal/i,
  /admob/i,
  /adsense/i,
  /appsflyer/i,
  /braze/i,
  /plausible/i,
  /^axios$/,
  /^node-fetch$/,
  /^got$/,
  /^superagent$/,
  /^ky$/,
  /^ws$/,
  /^socket\.io/,
  /^react-ga/,
];

const NETWORK_API_PATTERNS = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bURLSession\b/,
  /\bNSURLConnection\b/,
];

const URL_PATTERN = /https?:\/\/[^\s"'`)<>]+/g;

// Standard non-network XML/DTD schema URIs required by Apple plist & Android manifest tooling
const ALLOWED_SCHEMA_URLS = new Set([
  'http://www.apple.com/DTDs/PropertyList-1.0.dtd',
  'http://schemas.android.com/apk/res/android',
  'http://schemas.android.com/apk/res-auto',
  'http://schemas.android.com/tools',
]);

// React 18 production runtime embeds W3C DOM namespace strings & error-decoder doc string (no network calls)
const ALLOWED_REACT_DIST_PREFIXES = [
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'https://reactjs.org/docs/error-decoder.html',
];

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.swift',
  '.kt',
  '.java',
  '.xml',
  '.plist',
  '.pbxproj',
  '.gradle',
  '.kts',
  '.json',
  '.xcconfig',
]);

const violations = [];

function addViolation(file, reason) {
  violations.push(`${path.relative(ROOT, file)}: ${reason}`);
}

function walkFiles(dir, result = []) {
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.gradle' || entry.name === 'build') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, result);
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      result.push(full);
    }
  }
  return result;
}

function isBundledVendorJs(relPath) {
  return (
    (relPath.startsWith('dist/assets/') ||
      relPath.startsWith('ios/LocalFaceStudio/Resources/www/assets/') ||
      relPath.startsWith('android/app/src/main/assets/www/assets/')) &&
    relPath.endsWith('.js')
  );
}

function isAllowedUrl(relPath, url) {
  if (
    (relPath === 'ios/LocalFaceStudio/Info.plist' ||
      relPath.endsWith('AndroidManifest.xml') ||
      relPath.includes('android/app/src/main/res/')) &&
    ALLOWED_SCHEMA_URLS.has(url)
  ) {
    return true;
  }
  if (isBundledVendorJs(relPath)) {
    return ALLOWED_REACT_DIST_PREFIXES.some((prefix) => url.startsWith(prefix));
  }
  return false;
}

// 1. Audit package.json dependencies
const pkgPath = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  const deps = pkg[section] ?? {};
  for (const name of Object.keys(deps)) {
    if (BANNED_DEP_PATTERNS.some((re) => re.test(name))) {
      addViolation(pkgPath, `Banned network/analytics/telemetry dependency "${name}" in ${section}`);
    }
  }
}

// 2. Audit source, web entry, iOS, Android, and built dist/
const targets = [
  path.join(ROOT, 'index.html'),
  ...walkFiles(path.join(ROOT, 'src')),
  ...walkFiles(path.join(ROOT, 'ios')),
  ...walkFiles(path.join(ROOT, 'android')),
  ...walkFiles(path.join(ROOT, 'dist')),
];

for (const file of targets) {
  if (!fs.existsSync(file)) continue;
  const relPath = path.relative(ROOT, file).replaceAll('\\', '/');
  const content = fs.readFileSync(file, 'utf8');

  // Check URLs
  const urls = content.match(URL_PATTERN) ?? [];
  for (const url of urls) {
    if (!isAllowedUrl(relPath, url)) {
      addViolation(file, `Disallowed URL found: ${url}`);
    }
  }

  // Check network APIs
  for (const re of NETWORK_API_PATTERNS) {
    if (re.test(content)) {
      addViolation(file, `Disallowed network API pattern matched: ${re}`);
    }
  }

  // Check Android INTERNET permission (strip XML comments before checking)
  if (path.basename(file) === 'AndroidManifest.xml') {
    const uncommented = content.replace(/<!--[\s\S]*?-->/g, '');
    if (/android\.permission\.INTERNET/.test(uncommented)) {
      addViolation(file, 'android.permission.INTERNET must not be declared in AndroidManifest.xml');
    }
  }
}

if (violations.length > 0) {
  console.error('Privacy audit FAILED with violations:');
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `Privacy audit PASSED (${targets.length} files scanned across src/, index.html, ios/, android/${
    fs.existsSync(path.join(ROOT, 'dist')) ? ', dist/' : ''
  }; 0 network calls, 0 runtime URLs, 0 telemetry dependencies).`
);
