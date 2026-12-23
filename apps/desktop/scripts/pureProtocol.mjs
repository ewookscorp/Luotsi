// The renderer's build: lets the bundler leave out what the window never uses from the shared protocol and client
// packages. Their schemas are made at module load by calls the bundler can't prove free of side effects (z.object(…), X.extend(…),
// objects of them), so all of them, and zod with them, were in the window's first script and ran at every launch,
// though the window reads almost none. Each top-level `const` whose value isn't already known to be harmless is
// wrapped in a function call marked pure: one nothing reads is left out, one something reads runs as before.
// (main and the phone check what they read with these schemas, so only the renderer's build does this.)

/** values the bundler already knows have no side effects */
const KEEP = new Set(['Literal', 'Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'ClassExpression', 'TemplateLiteral']);

/** @returns {import('vite').Plugin} */
export function pureProtocol() {
  return {
    name: 'appubot-pure-protocol',
    enforce: 'post',
    transform(code, id) {
      if (!/[\\/]packages[\\/](protocol|client)[\\/]src[\\/][^?]*\.ts$/.test(id) || /\.test\.ts$/.test(id)) return null;
      const spans = [];
      for (const node of this.parse(code).body) {
        const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
        if (decl?.type !== 'VariableDeclaration') continue;
        for (const d of decl.declarations) if (d.init && !KEEP.has(d.init.type)) spans.push([d.init.start, d.init.end]);
      }
      if (!spans.length) return null;
      let out = code;
      for (const [s, e] of spans.reverse()) out = `${out.slice(0, s)}/* @__PURE__ */ (() => (${out.slice(s, e)}))()${out.slice(e)}`;
      return { code: out, map: null };
    },
  };
}
