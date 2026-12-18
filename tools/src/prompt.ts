/**
 * Questions `baack setup` asks in the person's own terminal. The token is read with nothing echoed.
 */

import { createInterface } from 'node:readline/promises';

export interface Terminal {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}

/** Asks a question with a default, echoing what's typed. */
export async function ask(terminal: Terminal, question: string, fallback: string): Promise<string> {
  const lines = createInterface({ input: terminal.input, output: terminal.output, terminal: true });
  try {
    const answer = (await lines.question(`${question} [${fallback}]: `)).trim();
    return answer || fallback;
  } finally {
    lines.close();
  }
}

/** Asks for a secret, echoing nothing. Enter ends it; Ctrl-C or Ctrl-D cancels. */
export function askHidden(terminal: Terminal, question: string): Promise<string> {
  const { input, output } = terminal;
  return new Promise((done, fail) => {
    output.write(question);
    let value = '';
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    const finish = (error?: Error) => {
      input.off('data', onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write('\n');
      if (error) fail(error);
      else done(value);
    };

    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u0003' || char === '\u0004') return finish(new Error('Cancelled.'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    input.on('data', onData);
  });
}
