import { createRequire } from 'node:module';
const require = createRequire('C:/Users/William/AppData/Roaming/npm/node_modules/genable-mcp/');
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:3458');
ws.on('open', () => { console.log('OPEN'); });
ws.on('message', (raw) => { console.log('RAWMSG:', raw.toString().slice(0, 2000)); });
ws.on('error', (e) => console.log('ERR', e.message));
setTimeout(() => { console.log('done'); process.exit(0); }, 8000);
