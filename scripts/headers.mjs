// The site's HTTP headers live in web/_headers (read natively by Netlify and Cloudflare Pages).
// Vercel needs the same rules in vercel.json; checkVercel() makes the build fail if they differ.

// _headers: a path pattern line, then indented "Name: value" lines. Supports exact paths and a trailing *.
export function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), headers: [] }; rules.push(cur); continue; }
    const i = line.indexOf(":");
    if (cur && i > 0) cur.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return rules;
}

export const matches = (pattern, path) => pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : pattern === path;

// "/pyodide/*" in _headers is "/pyodide/(.*)" in vercel.json.
const toVercelSource = (pattern) => pattern.endsWith("*") ? pattern.slice(0, -1) + "(.*)" : pattern;

export function vercelHeaders(rules) {
  return rules.map((r) => ({ source: toVercelSource(r.pattern), headers: r.headers.map(([key, value]) => ({ key, value })) }));
}

export function checkVercel(rules, vercelConfig) {
  const want = JSON.stringify(vercelHeaders(rules));
  const have = JSON.stringify(vercelConfig.headers || []);
  if (want !== have) {
    throw new Error("vercel.json headers don't match web/_headers. Update vercel.json \"headers\" to:\n" +
      JSON.stringify(vercelHeaders(rules), null, 2));
  }
}
