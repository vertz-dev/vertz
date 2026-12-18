#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveOptions, scaffold } from '@vertz/create-vertz-app';

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf-8'));

const USAGE = `Usage: create-vertz [name] [--template <type>]

Scaffold a new Vertz API project.

Options:
  --template <type>  Template to use (api) (default: "api")
  -V, --version      Print the version
  -h, --help         Print this help`;

// Parse args: create-vertz [name] [--template <type>]
let name;
let template;
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

if (args.includes('--version') || args.includes('-V')) {
  console.log(pkg.version);
  process.exit(0);
}

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--template' && i + 1 < args.length) {
    template = args[++i];
  } else if (!args[i].startsWith('-') && !name) {
    name = args[i];
  }
}

try {
  const resolved = await resolveOptions({ projectName: name, template });

  console.log(`Creating Vertz app: ${resolved.projectName} (v${pkg.version})`);

  const targetDir = process.cwd();
  await scaffold(targetDir, resolved);

  console.log(`\n✓ Created ${resolved.projectName}`);
  console.log(`\nNext steps:`);
  console.log(`  cd ${resolved.projectName}`);
  console.log(`  npm install`);
  console.log(`  npm run dev`);
} catch (error) {
  console.error('Error:', error instanceof Error ? error.message : error);
  process.exit(1);
}
