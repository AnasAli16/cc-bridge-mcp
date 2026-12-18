// A tiny zod-like schema builder: the subset CC Bridge's tool definitions use.
// Each schema produces JSON Schema (for tools/list) and validates arguments
// (for tools/call), so the server needs no dependencies.

class Schema {
  constructor(kind, extra = {}) {
    this.kind = kind;
    this.isOptional = false;
    this.desc = undefined;
    this.checks = {};
    Object.assign(this, extra);
  }
  _clone(patch) {
    const c = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
    c.checks = { ...this.checks };
    return Object.assign(c, patch);
  }
  optional() {
    return this._clone({ isOptional: true });
  }
  describe(d) {
    return this._clone({ desc: d });
  }
  min(n) {
    return this._clone({ checks: { ...this.checks, min: n } });
  }
  max(n) {
    return this._clone({ checks: { ...this.checks, max: n } });
  }
  length(n) {
    return this._clone({ checks: { ...this.checks, min: n, max: n } });
  }
  int() {
    return this._clone({ checks: { ...this.checks, int: true } });
  }

  toJSON() {
    const j = this._json();
    if (this.desc) j.description = this.desc;
    return j;
  }
  _json() {
    const c = this.checks;
    switch (this.kind) {
      case "string":
        return { type: "string", ...(c.min != null && { minLength: c.min }), ...(c.max != null && { maxLength: c.max }) };
      case "number":
        return { type: c.int ? "integer" : "number", ...(c.min != null && { minimum: c.min }), ...(c.max != null && { maximum: c.max }) };
      case "boolean":
        return { type: "boolean" };
      case "any":
        return {};
      case "literal":
        return { const: this.value };
      case "enum":
        return { type: "string", enum: this.values };
      case "array":
        return {
          type: "array",
          items: this.item.toJSON(),
          ...(c.min != null && { minItems: c.min }),
          ...(c.max != null && { maxItems: c.max }),
        };
      case "object":
        return objectJson(this.shape);
      case "record":
        return { type: "object", additionalProperties: this.value.toJSON() };
      case "union":
        return { anyOf: this.options.map((o) => o.toJSON()) };
    }
    return {};
  }

  /** Validate and return the value; throws an Error naming the bad path. */
  parse(v, path = "arguments") {
    if (v === undefined || v === null) {
      if (this.isOptional) return undefined;
      throw new Error(`${path} is required`);
    }
    const c = this.checks;
    const bad = (what) => {
      throw new Error(`${path} ${what}`);
    };
    switch (this.kind) {
      case "string":
        if (typeof v !== "string") bad("must be a string");
        if (c.min != null && v.length < c.min) bad(`must have at least ${c.min} characters`);
        if (c.max != null && v.length > c.max) bad(`must have at most ${c.max} characters`);
        return v;
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) bad("must be a number");
        if (c.int && !Number.isInteger(v)) bad("must be a whole number");
        if (c.min != null && v < c.min) bad(`must be at least ${c.min}`);
        if (c.max != null && v > c.max) bad(`must be at most ${c.max}`);
        return v;
      case "boolean":
        if (typeof v !== "boolean") bad("must be true or false");
        return v;
      case "any":
        return v;
      case "literal":
        if (v !== this.value) bad(`must be ${JSON.stringify(this.value)}`);
        return v;
      case "enum":
        if (!this.values.includes(v)) bad(`must be one of: ${this.values.join(", ")}`);
        return v;
      case "array":
        if (!Array.isArray(v)) bad("must be a list");
        if (c.min != null && v.length < c.min) bad(`must have at least ${c.min} item(s)`);
        if (c.max != null && v.length > c.max) bad(`must have at most ${c.max} item(s)`);
        return v.map((x, i) => this.item.parse(x, `${path}[${i}]`));
      case "object":
        if (typeof v !== "object" || Array.isArray(v)) bad("must be an object");
        return parseShape(this.shape, v, path);
      case "record":
        if (typeof v !== "object" || Array.isArray(v)) bad("must be an object");
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.value.parse(x, `${path}.${k}`)]));
      case "union": {
        for (const o of this.options) {
          try {
            return o.parse(v, path);
          } catch {}
        }
        bad("has the wrong type");
      }
    }
    return v;
  }
}

function objectJson(shape) {
  const properties = {};
  const required = [];
  for (const [k, s] of Object.entries(shape)) {
    properties[k] = s.toJSON();
    if (!s.isOptional) required.push(k);
  }
  return { type: "object", properties, ...(required.length && { required }) };
}

function parseShape(shape, v, path) {
  const out = {};
  for (const [k, s] of Object.entries(shape)) {
    const x = s.parse(v[k], path === "arguments" ? k : `${path}.${k}`);
    if (x !== undefined) out[k] = x;
  }
  return out;
}

export const z = {
  string: () => new Schema("string"),
  number: () => new Schema("number"),
  boolean: () => new Schema("boolean"),
  any: () => new Schema("any"),
  literal: (value) => new Schema("literal", { value }),
  enum: (values) => new Schema("enum", { values }),
  array: (item) => new Schema("array", { item }),
  object: (shape) => new Schema("object", { shape }),
  record: (value) => new Schema("record", { value }),
  union: (options) => new Schema("union", { options }),
};

/** A tool's input: a plain { name: schema } map, as in the tool definitions. */
export const shapeToJsonSchema = (shape) => objectJson(shape || {});
export const parseArgs = (shape, args) => parseShape(shape || {}, args || {}, "arguments");
