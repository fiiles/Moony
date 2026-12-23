import { describe, expect, it } from 'vitest';
import changelog from '../CHANGELOG.md?raw';
import mcpGuide from '../docs/mcp.md?raw';
import packageJson from '../package.json?raw';
import privacy from '../PRIVACY.md?raw';
import readme from '../README.md?raw';
import roadmap from '../ROADMAP.md?raw';
import cargoToml from '../src-tauri/Cargo.toml?raw';
import mcpServer from '../src-tauri/src/services/mcp/mod.rs?raw';
import syncFeature from '../src-tauri/src/services/sync/feature.rs?raw';
import tauriConf from '../src-tauri/tauri.conf.json?raw';
import { SUPPORTED_LANGUAGES } from './i18n/languages';

/**
 * The public descriptions of Moony say what the code does (docs/standards/workflow.md,
 * "Doc freshness rules"). These are the claims a machine can compare; the rest is the
 * pre-flight item "The public descriptions of Moony match what this release ships" in
 * docs/playbooks/release.md.
 */

function flag(name: string): boolean {
  const match = syncFeature.match(new RegExp(`pub const ${name}: bool = (true|false);`));
  expect(match, `${name} is not a plain bool constant in the sync feature module`).not.toBeNull();
  return match?.[1] === 'true';
}

/** The text of one `## ` section of a Markdown file, without the sections after it. */
function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(`## ${heading}`);
  expect(start, `no "## ${heading}" section`).toBeGreaterThanOrEqual(0);
  const next = markdown.indexOf('\n## ', start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

const NUMBER_WORDS: Record<number, string> = {
  8: 'eight',
  9: 'nine',
  10: 'ten',
  11: 'eleven',
  12: 'twelve',
  13: 'thirteen',
  14: 'fourteen',
};

describe('public descriptions match the code', () => {
  it('the README and the MCP guide state the number of MCP tools the server registers', () => {
    const tools = mcpServer.match(/#\[tool\(/g)?.length ?? 0;
    expect(tools).toBeGreaterThan(0);
    expect(readme, 'README.md, "Connect an AI assistant"').toContain(`offers ${tools} tools`);
    expect(mcpGuide, 'docs/mcp.md').toContain(`**${tools} tools`);
  });

  it('the README states the number of interface languages the app ships', () => {
    const locales = SUPPORTED_LANGUAGES.length;
    const word = NUMBER_WORDS[locales];
    expect(word, `add ${locales} to NUMBER_WORDS`).toBeDefined();
    expect(readme, 'the line of platforms under the README title').toContain(`${word} languages`);
  });

  it('the three manifests carry the same version', () => {
    const npm = (JSON.parse(packageJson) as { version: string }).version;
    const tauri = (JSON.parse(tauriConf) as { version: string }).version;
    const cargo = cargoToml.match(/^version = "([^"]+)"/m)?.[1];
    expect(tauri).toBe(npm);
    expect(cargo).toBe(npm);
  });

  it('the bundle description mentions sync exactly while sync is released', () => {
    const description = (JSON.parse(tauriConf) as { bundle: { longDescription: string } }).bundle
      .longDescription;
    expect(/\bsync\b/i.test(description)).toBe(flag('RELEASED'));
  });

  it('the roadmap lists the Moony cloud as in development exactly while it is switched off', () => {
    const inDevelopment = section(roadmap, 'In development');
    expect(/Moony cloud/i.test(inDevelopment)).toBe(!flag('HOSTED_RELEASED'));
  });

  it('the privacy text says the Moony cloud is not open exactly while it is switched off', () => {
    const start = privacy.indexOf('**Moony cloud.**');
    expect(start, 'no "**Moony cloud.**" paragraph').toBeGreaterThanOrEqual(0);
    const paragraph = privacy.slice(start, privacy.indexOf('\n\n', start));
    expect(/\bis not open yet\b/.test(paragraph)).toBe(!flag('HOSTED_RELEASED'));
  });

  it('the changelog keeps what is switched off out of every released version', () => {
    const sections = changelog.split(/\n(?=## \[)/).filter((part) => part.startsWith('## ['));
    expect(sections[0]?.startsWith('## [Unreleased]'), 'Unreleased is the first section').toBe(
      true
    );
    for (const released of sections.slice(1)) {
      const version = released.slice(0, released.indexOf('\n'));
      expect(released, version).not.toContain('### Built, switched off');
      if (!flag('HOSTED_RELEASED')) {
        expect(released, version).not.toContain('Moony cloud plans and payments');
      }
    }
  });
});
