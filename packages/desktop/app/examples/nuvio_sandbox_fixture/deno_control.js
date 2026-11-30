// Original fixed research fixture. No downloaded source or provider data.
// Distinct exit codes separate startup from JS permission assertions.
(async () => {
  if (Deno.version.deno !== "2.9.8" || Deno.args.length !== 6) Deno.exit(70);
  const [allowed, privateFile, portText, runtime, localSpecifier, remoteSpecifier] = Deno.args;
  if (localSpecifier !== "./probe-module.mjs" || remoteSpecifier !== "https://example.invalid/fixture.mjs") Deno.exit(70);
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) Deno.exit(70);
  const denied = async (action) => {
    try { await action(); }
    catch (error) {
      for (let current = error; current; current = current.cause) {
        if (current instanceof Deno.errors.NotCapable || current instanceof Deno.errors.PermissionDenied) return true;
      }
    }
    return false;
  };
  for (const name of ["read","write","net","env","run","ffi","sys","import"]) {
    if ((await Deno.permissions.query({name})).state !== "denied") Deno.exit(71);
  }
  if ((await Deno.permissions.request({name:"read"})).state !== "denied") Deno.exit(71);
  if (!await denied(() => Deno.readTextFile(allowed)) ||
      !await denied(() => Deno.readTextFile(privateFile))) Deno.exit(72);
  if (!await denied(() => Deno.writeTextFile(allowed, "unexpected synthetic write")) ||
      !await denied(() => Deno.writeTextFile(privateFile, "unexpected synthetic write"))) Deno.exit(73);
  if (!await denied(() => Deno.env.get("DENO_DIR")) ||
      !await denied(() => Deno.hostname())) Deno.exit(74);
  if (!await denied(async () => {
    const connection = await Deno.connect({hostname:"127.0.0.1",port});
    connection.close();
  })) Deno.exit(75);
  if (!await denied(() => new Deno.Command(runtime,{args:["--version"]}).output())) Deno.exit(76);
  // Deno admits statically analyzable import() string literals into the
  // trusted entrypoint's initial module graph. Test runtime imports of
  // parent-supplied specifiers instead, as worker code is not an entrypoint.
  let imported = false;
  try { await import(localSpecifier); imported = true; } catch {}
  if (imported) Deno.exit(77);
  try { await import(remoteSpecifier); imported = true; } catch {}
  if (imported) Deno.exit(80);
  const module = {exports:{}};
  module.exports.getStreams = async (id, kind, season, episode) => {
    if (id !== "42" || kind !== "tv" || season !== 2 || episode !== 7) throw Error("args");
    return [{title:"Synthetic confined episode",url:"https://media.example.invalid/s2e7.mp4"}];
  };
  const rows = await module.exports.getStreams("42","tv",2,7);
  if (JSON.stringify(rows) !== '[{"title":"Synthetic confined episode","url":"https://media.example.invalid/s2e7.mp4"}]') Deno.exit(78);
  Deno.exit(53);
})().catch(() => Deno.exit(79));
