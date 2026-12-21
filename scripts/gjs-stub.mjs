// Enough of GLib, Gio and libsoup for Node to run linux/gjs/save.js, savelinks.js and http.js as they are
// (scripts/linux-save.test.mjs). `globalThis.net(method, url, body)` answers each request:
// { status, type, body, url } (url: where its redirects led), or null for no answer.
import { register } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';

globalThis.gjsStub = { fs, path };
const LIBS = {
  GLib: `const { fs, path } = globalThis.gjsStub;
    export default { PRIORITY_DEFAULT: 0, Bytes: class { constructor(d) { this.data = d; } },
      get_user_data_dir: () => process.env.STUB_DATA, get_user_config_dir: () => process.env.STUB_DATA, get_home_dir: () => process.env.STUB_DATA,
      build_filenamev: (parts) => path.join(...parts), mkdir_with_parents: (d, mode) => fs.mkdirSync(d, { recursive: true, mode }),
      file_get_contents: (f) => [true, fs.readFileSync(f)], file_set_contents: (f, t) => fs.writeFileSync(f, t), unlink: (f) => fs.unlinkSync(f) };`,
  Gio: `const { fs } = globalThis.gjsStub;
    export default { FileQueryInfoFlags: { NONE: 0 }, File: { new_for_path: (d) => ({ enumerate_children: () => {
      const names = fs.readdirSync(d); return { next_file: () => { const n = names.shift(); return n ? { get_name: () => n } : null; } }; } }) } };`,
  Soup: `const headers = () => { const h = []; return { append: (k, v) => h.push([k, v]), get_content_type: () => [null], get_list: () => null, get_one: () => null, foreach: () => {} }; };
    class Message {
      static new(method, url) { const m = new Message(); m.method = method; m.url = url; m.request = headers(); return m; }
      get_request_headers() { return this.request; }
      get_response_headers() { return { ...headers(), get_content_type: () => [this.reply.type || 'application/json'] }; }
      set_flags() {} set_request_body_from_bytes(type, bytes) { this.body = new TextDecoder().decode(bytes.data); }
      get_uri() { return { to_string: () => this.reply.url || this.url }; }
      get_status() { return this.reply.status; } get status_code() { return this.reply.status; }
    }
    const ask = (m) => { m.reply = globalThis.net(m.method, m.url, m.body); if (!m.reply) throw new Error('no answer'); return new TextEncoder().encode(m.reply.body || ''); };
    class Session {
      send_async(m, p, c, done) { queueMicrotask(() => done({ send_finish: () => { let rest = ask(m); return {
        read_bytes_async: (n, p2, c2, next) => queueMicrotask(() => next({ read_bytes_finish: () => ({ get_data: () => { const d = rest; rest = new Uint8Array(0); return d; } }) })),
        close_async: () => {} }; } })); }
      send_and_read_async(m, p, c, done) { queueMicrotask(() => done({ send_and_read_finish: () => { const d = ask(m); return { get_data: () => d }; } })); }
    }
    export default { Message, Session, MessageFlags: { NO_REDIRECT: 1 } };`,
};
const hooks = `const LIBS = ${JSON.stringify(LIBS)};
export async function resolve(s, c, next) { const m = s.match(/^gi:\\/\\/(\\w+)/); return m ? { url: 'gi-stub:' + m[1], shortCircuit: true } : next(s, c); }
export async function load(u, c, next) { return u.startsWith('gi-stub:') ? { format: 'module', source: LIBS[u.slice(8)], shortCircuit: true } : next(u, c); }`;
register('data:text/javascript,' + encodeURIComponent(hooks));
