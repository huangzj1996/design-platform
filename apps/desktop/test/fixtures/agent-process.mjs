import process from 'node:process';
import console from 'node:console';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { writeFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';

const socket = connect(Number(process.argv[2]), '127.0.0.1');
const lines = createInterface({ input: socket });
socket.write(
  JSON.stringify({
    prompt: await text(process.stdin),
    address: process.env.DESIGN_MCP_ADDRESS,
    token: process.env.DESIGN_MCP_TOKEN,
  }) + '\n',
);

for await (const line of lines) {
  const { reply, failed, event } = JSON.parse(line);
  if (event) {
    console.log(JSON.stringify(event));
    continue;
  }
  if (failed) process.exitCode = 1;
  else
    await writeFile(
      process.argv[process.argv.indexOf('--output-last-message') + 1],
      reply,
    );
  socket.end();
  break;
}
