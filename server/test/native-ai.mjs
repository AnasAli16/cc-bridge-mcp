import { runNativeJsx } from "../src/native.mjs";
const t0 = Date.now();
console.log(JSON.stringify(await runNativeJsx("illustrator", "return { v: app.version, docs: app.documents.length, ar: ARGS.s, arr:[1,'x',{a:null}] };", { s: "نشرة الأخبار" })), Date.now() - t0, "ms");
