import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('FutureZar Firebase Phase 1A Foundation Static Security Checks', () => {
  it('configures .firebaserc with exact project ID futurezar-b9ba2', () => {
    const firebaserc = JSON.parse(fs.readFileSync(path.join(root, '.firebaserc'), 'utf8'));
    expect(firebaserc.projects.default).toBe('futurezar-b9ba2');
  });

  it('configures Auth and Firestore Emulators in firebase.json', () => {
    const fb = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
    expect(fb.firestore.rules).toBe('firestore.rules');
    expect(fb.firestore.indexes).toBe('firestore.indexes.json');
    expect(fb.emulators.auth.port).toBe(9099);
    expect(fb.emulators.firestore.port).toBe(8080);
  });

  it('enforces deny-by-default and Custom Claims in firestore.rules with zero public wildcards', () => {
    const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('request.auth.token.role');
    expect(rules).toContain('allow read, write: if false;');
    expect(rules).not.toMatch(/allow\s+(read|write|read\s*,\s*write)\s*:\s*if\s+true/);
    expect(rules).toContain("'super_admin'");
    expect(rules).toContain("'admin'");
    expect(rules).toContain("'management'");
    expect(rules).toContain("'hr'");
    expect(rules).toContain("'corporate'");
    expect(rules).toContain("'vendor'");
    expect(rules).toContain("'candidate'");
  });

  it('ensures .env.local is excluded in .gitignore and no firebase-admin SDK is referenced in src/', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.env.local');

    const walk = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries.flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    };

    const srcFiles = walk(path.join(root, 'src')).filter((f) => /\.(js|jsx|ts|tsx)$/.test(f));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('firebase-admin');
      expect(content).not.toContain('PRIVATE KEY-----');
    }
  });
});
