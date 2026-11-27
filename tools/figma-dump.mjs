// Read-only Figma dump client — talks directly to the genable WS relay on 3458.
// Usage: node figma-dump.mjs <toolName> <jsonParamsFile> <outFile>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/William/AppData/Roaming/npm/node_modules/genable-mcp/');
const WebSocket = require('ws');

const [toolName, paramsFile, outFile] = process.argv.slice(2);
const parameters = paramsFile && fs.existsSync(paramsFile)
  ? JSON.parse(fs.readFileSync(paramsFile, 'utf8').replace(/^\uFEFF/, ''))
  : {};

const ws = new WebSocket('ws://127.0.0.1:3458');
const requestId = `audit_${Date.now()}`;

const timer = setTimeout(() => {
  console.error('TIMEOUT');
  process.exit(2);
}, 120000);

ws.on('open', () => {
  ws.send(JSON.stringify({ type: 'identify', name: 'audit-readonly', fileKey: 'audit', fileName: 'audit' }));
  ws.send(JSON.stringify({ requestId, toolName, parameters }));
});

ws.on('message', (raw) => {
  let msg;
  try { msg = JSON.parse(raw.toString()); } catch { return; }
  if (msg.requestId !== requestId) {
    // ignore relay chatter / identify acks
    return;
  }
  clearTimeout(timer);
  const text = JSON.stringify(msg, null, 2);
  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, text);
    console.error(`WROTE ${outFile} (${text.length} bytes)`);
  } else {
    process.stdout.write(text);
  }
  ws.close();
  process.exit(0);
});

ws.on('error', (e) => {
  console.error('WS ERROR', e.message);
  process.exit(3);
});
