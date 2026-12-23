#!/usr/bin/env node
// R2-17 dependency audit: static usage analysis over the import graph.
// Usage: node scripts/dep-audit.mjs [--apply]
//   default: report only; --apply removes unused deps from package.json
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const deps = { ...pkg.dependencies };

// collect every import/require/jest-mock source across the shipped source tree
let grep;
try {
  grep = execSync(
    `rg -o --no-filename "(from ['\\"]([^'\\"]+)['\\"]|require\\(['\\"]([^'\\"]+)['\\"]\\)|import\\(['\\"]([^'\\"]+)['\\"]\\)|import ['\\"]([^'\\"]+)['\\"]\\))" src electron scripts -g '!node_modules' || true`,
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
} catch (e) {
  grep = '';
}
const specifiers = new Set();
for (const line of grep.split('\n')) {
  const m = line.match(/['"]([^'"]+)['"]/);
  if (m) specifiers.add(m[1]);
}

// bare package name from a specifier
const bare = (spec) => {
  if (spec.startsWith('@')) {
    // @scope/name or @scope/name/sub
    const parts = spec.split('/');
    return parts.slice(0, 2).join('/');
  }
  return spec.split('/')[0];
};

const used = new Set();
for (const s of specifiers) {
  if (s.startsWith('.') || s.startsWith('/')) continue;
  used.add(bare(s));
}
// dependencies also referenced by config/workflows (keep-list)
const keepList = [
  'prisma', // CLI used by bun run db:push / prisma generate
  'tailwindcss', // referenced by postcss + tailwind config
  '@tailwindcss/postcss',
  'typescript',
  'eslint',
  'eslint-config-next',
  'bun-types',
  '@types/react',
  '@types/react-dom',
  '@types/bcryptjs',
  'tw-animate-css',
];

const unused = [];
const usedList = [];
for (const [name, version] of Object.entries(deps)) {
  const isUsed = used.has(name);
  const keep = keepList.includes(name);
  if (isUsed) usedList.push(name);
  else if (keep) usedList.push(`${name} (config/toolchain keep)`);
  else unused.push(name);
}

console.log('USED (' + usedList.length + '):');
usedList.forEach((n) => console.log('  +', n));
console.log('\nUNUSED (' + unused.length + '):');
unused.forEach((n) => console.log('  -', n, deps[n]));

if (process.argv.includes('--apply')) {
  const before = Object.keys(pkg.dependencies).length;
  for (const n of unused) delete pkg.dependencies[n];
  writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
  console.log(`\npackage.json updated: ${before} -> ${Object.keys(pkg.dependencies).length} dependencies`);
}
