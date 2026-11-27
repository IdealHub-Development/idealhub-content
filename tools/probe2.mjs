import { createRequire } from 'node:module';
const require = createRequire('C:/Users/William/AppData/Roaming/npm/node_modules/genable-mcp/');
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:3458');
const rid = 'audit_probe_1';
ws.on('open', () => {
  console.log('OPEN');
  ws.send(JSON.stringify({ requestId: rid, toolName: 'inspect', parameters: { node: '308:32069', depth: 2 } }));
});
ws.on('message', (raw) => { console.log('RAWMSG:', raw.toString().slice(0, 1500)); });
ws.on('error', (e) => console.log('ERR', e.message));
setTimeout(() => { console.log('done'); process.exit(0); }, 15000);
