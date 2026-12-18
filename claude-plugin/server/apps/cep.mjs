// Audition and Media Encoder: ExtendScript run by the CC Bridge background
// extension (CEP) inside the app. The extension starts with the app and
// connects to the hub by itself; it has no window.
import { buildJsx, parseEnvelope } from "../jsx.mjs";
import { z } from "../lib/schema.mjs";

export async function runCep(bridge, app, body, args = {}, timeoutMs = 120000) {
  const code = buildJsx(body, args);
  const out = await bridge.call(app, "evalScript", { code }, timeoutMs);
  if (out === "EvalScript error.") throw new Error("The script could not run (syntax error, or ExtendScript is busy).");
  return parseEnvelope(out, app === "audition" ? "Audition" : "Media Encoder");
}

export const cepRawTools = [
  {
    app: "mediaencoder",
    name: "media_encoder_run_jsx",
    script: true,
    timeoutMs: 600000,
    description:
      "Run your own ExtendScript inside Adobe Media Encoder (app.getFrontend(), app.getEncoderHost(), app.getExporter()). The code is a function body: `return` a JSON-friendly value; ARGS holds the args object. ES3: no let/const/arrow functions.",
    input: { code: z.string(), args: z.record(z.any()).optional() },
  },
  {
    app: "audition",
    name: "audition_run_jsx",
    script: true,
    timeoutMs: 600000,
    description:
      "Run your own ExtendScript inside Adobe Audition (app.documents, app.activeDocument, app.transport, …). The code is a function body: `return` a JSON-friendly value; ARGS holds the args object. ES3: no let/const/arrow functions.",
    input: { code: z.string(), args: z.record(z.any()).optional() },
  },
];
