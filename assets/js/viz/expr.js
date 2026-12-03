// Formulas for charts, such as "x * n <= 60 ? x : x * (60 / (x * n)) ^ n".
//
// The syntax is JavaScript's arithmetic with ^ for powers: + - * / % ^,
// comparisons (< <= > >= == !=), && || !, the ternary a ? b : c, and the
// functions below. Formulas are parsed once into plain functions; nothing is
// passed to eval.

const FUNCTIONS = {
  abs: Math.abs,
  sqrt: Math.sqrt,
  exp: Math.exp,
  log: Math.log,
  log2: Math.log2,
  log10: Math.log10,
  pow: Math.pow,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  min: Math.min,
  max: Math.max,
  clamp: (value, low, high) => Math.min(Math.max(value, low), high),
};

const CONSTANTS = { pi: Math.PI, e: Math.E };

const TOKEN = /\s*(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|[A-Za-z_]\w*|<=|>=|==|!=|&&|\|\||[-+*/%^()<>!?:,])/y;

function tokenize(source) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    if (/^\s*$/.test(source.slice(TOKEN.lastIndex))) break;
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) throw new SyntaxError(`unexpected “${source.slice(start).trim()[0]}” in “${source}”`);
    tokens.push(match[1]);
  }
  return tokens;
}

// Compiles a formula into a function of a scope object, e.g. { x: 3, n: 2 }.
// `names` lists the variables the formula may use.
export function compile(source, names = []) {
  if (typeof source === "number") return () => source;
  const text = String(source);
  const tokens = tokenize(text);
  const known = new Set(names);
  let index = 0;

  const peek = () => tokens[index];
  const take = (expected) => {
    const token = tokens[index];
    if (expected !== undefined && token !== expected) {
      throw new SyntaxError(`expected “${expected}” ${token ? `before “${token}”` : "at the end"} in “${text}”`);
    }
    index += 1;
    return token;
  };

  const ternary = () => {
    const test = or();
    if (peek() !== "?") return test;
    take("?");
    const yes = ternary();
    take(":");
    const no = ternary();
    return (scope) => (test(scope) ? yes(scope) : no(scope));
  };
  const or = () => {
    let left = and();
    while (peek() === "||") {
      take();
      const a = left;
      const b = and();
      left = (scope) => (a(scope) || b(scope) ? 1 : 0);
    }
    return left;
  };
  const and = () => {
    let left = comparison();
    while (peek() === "&&") {
      take();
      const a = left;
      const b = comparison();
      left = (scope) => (a(scope) && b(scope) ? 1 : 0);
    }
    return left;
  };
  const comparisons = {
    "<": (a, b) => a < b,
    "<=": (a, b) => a <= b,
    ">": (a, b) => a > b,
    ">=": (a, b) => a >= b,
    "==": (a, b) => a === b,
    "!=": (a, b) => a !== b,
  };
  const comparison = () => {
    const left = sum();
    const compare = comparisons[peek()];
    if (!compare) return left;
    take();
    const right = sum();
    return (scope) => (compare(left(scope), right(scope)) ? 1 : 0);
  };
  const sum = () => {
    let left = product();
    while (peek() === "+" || peek() === "-") {
      const op = take();
      const a = left;
      const b = product();
      left = op === "+" ? (scope) => a(scope) + b(scope) : (scope) => a(scope) - b(scope);
    }
    return left;
  };
  const product = () => {
    let left = unary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = take();
      const a = left;
      const b = unary();
      if (op === "*") left = (scope) => a(scope) * b(scope);
      else if (op === "/") left = (scope) => a(scope) / b(scope);
      else left = (scope) => a(scope) % b(scope);
    }
    return left;
  };
  const unary = () => {
    if (peek() === "-") {
      take();
      const value = unary();
      return (scope) => -value(scope);
    }
    if (peek() === "+") {
      take();
      return unary();
    }
    if (peek() === "!") {
      take();
      const value = unary();
      return (scope) => (value(scope) ? 0 : 1);
    }
    return power();
  };
  const power = () => {
    const base = primary();
    if (peek() !== "^") return base;
    take();
    const exponent = unary(); // right-associative: 2^3^2 is 2^9
    return (scope) => base(scope) ** exponent(scope);
  };
  const primary = () => {
    const token = take();
    if (token === undefined) throw new SyntaxError(`“${text}” ends too early`);
    if (token === "(") {
      const inner = ternary();
      take(")");
      return inner;
    }
    if (/^[\d.]/.test(token)) {
      const value = Number(token);
      return () => value;
    }
    if (/^[A-Za-z_]/.test(token)) {
      if (peek() === "(") {
        const fn = FUNCTIONS[token];
        if (!fn) throw new SyntaxError(`there is no function “${token}” (try ${Object.keys(FUNCTIONS).join(", ")})`);
        take("(");
        const args = [];
        if (peek() !== ")") {
          args.push(ternary());
          while (peek() === ",") {
            take();
            args.push(ternary());
          }
        }
        take(")");
        return (scope) => fn(...args.map((arg) => arg(scope)));
      }
      if (known.has(token)) return (scope) => scope[token];
      if (token in CONSTANTS) {
        const value = CONSTANTS[token];
        return () => value;
      }
      throw new SyntaxError(`“${token}” is not defined in “${text}” (you can use ${[...known, "pi", "e"].join(", ")})`);
    }
    throw new SyntaxError(`unexpected “${token}” in “${text}”`);
  };

  const result = ternary();
  if (index < tokens.length) throw new SyntaxError(`unexpected “${tokens[index]}” in “${text}”`);
  return result;
}
