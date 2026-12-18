import { strict as assert } from 'node:assert';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { run } from '../src/cli.ts';
import { AREAS, allTools, toolHelp } from '../src/tools/registry.ts';

async function baack(argv: string[]) {
  let out = '';
  const code = await run(argv, {
    out: (text) => {
      out += text;
    },
    env: { BAACK_CONFIG_FILE: '/nonexistent/baack/env' },
    terminal: { input: new PassThrough() as unknown as NodeJS.ReadStream, output: new PassThrough() as unknown as NodeJS.WriteStream },
  });
  return { code, out };
}

describe('the tool registry', () => {
  it('has unique names, a known area, a summary and help for every tool', () => {
    const names = new Set<string>();
    for (const tool of allTools()) {
      assert.ok(!names.has(tool.name), `two tools named ${tool.name}`);
      names.add(tool.name);
      assert.ok(AREAS.includes(tool.area), `${tool.name}: unknown area ${tool.area}`);
      assert.ok(tool.summary.length > 10, `${tool.name}: no summary`);
      assert.match(toolHelp(tool), new RegExp(tool.name));
    }
  });

  it('parses: every option name has one type across tools and built-in commands', async () => {
    const { code, out } = await baack(['--help']);
    assert.equal(code, 0, out);
  });

  it('refuses an option a tool does not take, and --apply on a read tool', async () => {
    const read = allTools().find((tool) => !tool.write);
    if (!read) return;
    const other = allTools().flatMap((tool) => Object.keys(tool.options)).find((name) => !(name in read.options));
    const env = ['--env', '/nonexistent/.env.test'];
    if (other) {
      const type = allTools().find((tool) => tool.options[other])!.options[other]!.type;
      const { code, out } = await baack([read.area, read.name, `--${other}`, ...(type === 'string' ? ['x'] : []), ...env]);
      assert.equal(code, 1);
      assert.match(out, /UNKNOWN_OPTION/);
    }
    const applied = await baack([read.area, read.name, '--apply', 'x', ...env]);
    assert.match(applied.out, /UNKNOWN_OPTION/);
  });
});
