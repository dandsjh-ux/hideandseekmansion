// Packs web/ into one file and compiles the host program: node server/build.mjs
// Uses the C# compiler that is already part of Windows, so nothing has to be installed.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), web = path.join(root, 'web'), out = path.join(root, 'server', 'web.pack');
const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } })(web);
const head = [], blobs = []; let raw = 0;
for (const p of files) { const b = fs.readFileSync(p), z = zlib.gzipSync(b, { level: 9 }), gz = z.length < b.length * .97, d = gz ? z : b; raw += b.length; blobs.push(d); head.push('/' + path.relative(web, p).replace(/\\/g, '/') + '|' + d.length + '|' + (gz ? 1 : 0)); }
const h = Buffer.from(head.join('\n')), n = Buffer.alloc(4); n.writeInt32LE(h.length); fs.writeFileSync(out, Buffer.concat([n, h, ...blobs]));
const csc = ['Framework64', 'Framework'].map(f => `C:/Windows/Microsoft.NET/${f}/v4.0.30319/csc.exe`).find(fs.existsSync), exe = path.join(root, 'HideAndSeekMansion.exe');
execFileSync(csc, ['/nologo', '/optimize+', '/target:winexe', '/platform:anycpu', '/out:' + exe, '/win32icon:' + path.join(root, 'server', 'icon.ico'), '/resource:' + out + ',web.pack', '/r:System.dll,System.Core.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll', path.join(root, 'server', 'Host.cs')], { stdio: 'inherit' });
fs.unlinkSync(out); console.log(files.length, 'files,', (raw / 1e6).toFixed(1), 'MB ->', (fs.statSync(exe).size / 1e6).toFixed(1), 'MB', exe);
