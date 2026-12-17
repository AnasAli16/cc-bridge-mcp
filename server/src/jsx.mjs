// Builds ExtendScript (ES3) programs for After Effects, Photoshop and
// Illustrator. Each program receives ARGS, runs a function body and returns
// (or writes to a file) a JSON envelope {ok, result | error}.

// Compact JSON.stringify for ExtendScript, which has no JSON object.
const JSON_POLYFILL = `
var __J = {
  q: function (s) {
    return '"' + String(s).replace(/[\\\\"\\u0000-\\u001f\\u2028\\u2029]/g, function (c) {
      var m = { '"': '\\\\"', '\\\\': '\\\\\\\\', '\\n': '\\\\n', '\\r': '\\\\r', '\\t': '\\\\t', '\\b': '\\\\b', '\\f': '\\\\f' };
      return m[c] || ('\\\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
    }) + '"';
  },
  s: function (v, depth) {
    depth = depth || 0;
    if (depth > 40) return 'null';
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'string') return __J.q(v);
    if (t === 'function') return 'null';
    if (v instanceof Array) {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(__J.s(v[i], depth + 1));
      return '[' + a.join(',') + ']';
    }
    if (v instanceof File || v instanceof Folder) return __J.q(v.fsName);
    var o = [];
    for (var k in v) {
      if (!v.hasOwnProperty || v.hasOwnProperty(k)) {
        var x = v[k];
        if (typeof x === 'function' || x === undefined) continue;
        o.push(__J.q(k) + ':' + __J.s(x, depth + 1));
      }
    }
    return '{' + o.join(',') + '}';
  }
};
`;

/**
 * @param {string} body   ExtendScript function body; `return` a value.
 * @param {object} args   Made available as ARGS.
 * @param {object} opts   {undo: "label" (AE undo group), resultFile: path to write UTF-8 JSON}
 */
export function buildJsx(body, args = {}, opts = {}) {
  const undoOpen = opts.undo ? `app.beginUndoGroup(${JSON.stringify(opts.undo)});` : "";
  const undoClose = opts.undo ? `try { app.endUndoGroup(); } catch (__u) {}` : "";
  const write = opts.resultFile
    ? `
  var __f = new File(${JSON.stringify(opts.resultFile.replace(/\\/g, "/"))});
  __f.encoding = 'UTF-8';
  __f.open('w');
  __f.write(__out);
  __f.close();`
    : "";
  return `(function () {
${JSON_POLYFILL}
var ARGS = ${JSON.stringify(args)};
var __out;
${undoOpen}
try {
  var __r = (function () {
${body}
  })();
  __out = __J.s({ ok: true, result: __r === undefined ? null : __r });
} catch (e) {
  __out = __J.s({ ok: false, error: String(e) + (e && e.line ? ' (line ' + e.line + ')' : '') });
}
${undoClose}
${write}
return __out;
})();`;
}

export function parseEnvelope(text, app) {
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    throw new Error(`${app} returned an unreadable result: ${String(text).slice(0, 300)}`);
  }
  if (!env || typeof env !== "object" || !("ok" in env)) return env;
  if (!env.ok) throw new Error(env.error || `${app} script failed`);
  return env.result;
}
