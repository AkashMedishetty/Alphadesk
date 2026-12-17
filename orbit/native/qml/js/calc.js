.pragma library
// Calculator: a small, safe expression evaluator (no eval). Recursive descent over tokens.
//   expr    := term (("+" | "−") term)*          a ± b% means a ± a·b/100
//   term    := unary (("×" | "÷" | "mod") unary | <implicit ×> unary)*
//   unary   := ("−" | "+") unary | power
//   power   := postfix ("^" unary)?               right-associative, binds tighter than unary minus
//   postfix := primary ("!" | "%")*
//   primary := number | π | e | Ans | func "(" expr ")" | func primary | "(" expr ")"
// Unclosed parentheses are closed at the end. Angles in degrees or radians.

var FUNCS = {
    "sin": function (x, deg) { return Math.sin(deg ? x * Math.PI / 180 : x); },
    "cos": function (x, deg) { return Math.cos(deg ? x * Math.PI / 180 : x); },
    "tan": function (x, deg) {
        if (deg && Math.abs(((x % 180) + 180) % 180 - 90) < 1e-12) throw new Error("Undefined");
        return Math.tan(deg ? x * Math.PI / 180 : x);
    },
    "asin": function (x, deg) { var r = Math.asin(x); return deg ? r * 180 / Math.PI : r; },
    "acos": function (x, deg) { var r = Math.acos(x); return deg ? r * 180 / Math.PI : r; },
    "atan": function (x, deg) { var r = Math.atan(x); return deg ? r * 180 / Math.PI : r; },
    "ln": function (x) { return Math.log(x); },
    "log": function (x) { return Math.log(x) / Math.LN10; },
    "√": function (x) { return Math.sqrt(x); },
    "∛": function (x) { return Math.cbrt(x); },
    "abs": function (x) { return Math.abs(x); }
};
// display spellings → function names
var ALIASES = { "sin⁻¹": "asin", "cos⁻¹": "acos", "tan⁻¹": "atan", "sqrt": "√", "cbrt": "∛" };

function lex(s) {
    var out = [], i = 0;
    while (i < s.length) {
        var c = s[i];
        if (c === " ") { i++; continue; }
        var num = /^(\d+\.?\d*|\.\d+)(e[+\-−]?\d+)?/.exec(s.slice(i));
        if (num) { out.push({ t: "num", v: parseFloat(num[0].replace("−", "-")) }); i += num[0].length; continue; }
        var word = /^(sin⁻¹|cos⁻¹|tan⁻¹|asin|acos|atan|sin|cos|tan|ln|log|sqrt|cbrt|abs|mod|Ans|pi|π|√|∛|e)/.exec(s.slice(i));
        if (word) {
            var w = word[0];
            if (w === "π" || w === "pi") out.push({ t: "num", v: Math.PI, c: true });
            else if (w === "e") out.push({ t: "num", v: Math.E, c: true });
            else if (w === "Ans") out.push({ t: "ans" });
            else if (w === "mod") out.push({ t: "op", v: "mod" });
            else out.push({ t: "fn", v: ALIASES[w] || w });
            i += w.length;
            continue;
        }
        if ("+-−*×/÷^".indexOf(c) >= 0) {
            out.push({ t: "op", v: c === "-" ? "−" : c === "*" ? "×" : c === "/" ? "÷" : c });
            i++;
            continue;
        }
        if (c === "(" || c === ")" || c === "!" || c === "%") { out.push({ t: c }); i++; continue; }
        throw new Error("Unknown symbol " + c);
    }
    return out;
}

function gamma(z) {
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    z -= 1;
    var g = 7, p = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
                    -176.61571892801, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    var x = p[0];
    for (var i = 1; i < g + 2; i++) x += p[i] / (z + i);
    var t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
function factorial(n) {
    if (n < 0 && n === Math.floor(n)) throw new Error("Undefined");
    if (n === Math.floor(n)) {
        if (n > 170) return Infinity;
        var r = 1;
        for (var i = 2; i <= n; i++) r *= i;
        return r;
    }
    return gamma(n + 1);
}

/** Evaluate an expression string. Returns a finite number or throws Error. */
function evaluate(src, deg, ans) {
    var toks = lex(src), pos = 0;
    var peek = function () { return toks[pos]; };
    var next = function () { return toks[pos++]; };
    var isStart = function (k) { return k && (k.t === "num" || k.t === "ans" || k.t === "fn" || k.t === "("); };

    function primary() {
        var k = next();
        if (!k) throw new Error("Incomplete");
        if (k.t === "num") return k.v;
        if (k.t === "ans") return ans || 0;
        if (k.t === "(") {
            var v = expr();
            if (peek() && peek().t === ")") next();
            else if (peek()) throw new Error("Missing )");
            return v;
        }
        if (k.t === "fn") {
            var arg = peek() && peek().t === "(" ? primary() : postfix().v;
            var r = FUNCS[k.v](arg, deg);
            return r;
        }
        throw new Error("Incomplete");
    }
    function postfix() {
        var v = primary(), pct = false;
        while (peek() && (peek().t === "!" || peek().t === "%")) {
            if (next().t === "!") { v = factorial(v); pct = false; }
            else { v = v / 100; pct = true; }
        }
        return { v: v, pct: pct };
    }
    function power() {
        var b = postfix();
        if (peek() && peek().t === "op" && peek().v === "^") {
            next();
            var e = unary();
            return { v: Math.pow(b.v, e.v), pct: false };
        }
        return b;
    }
    function unary() {
        var k = peek();
        if (k && k.t === "op" && (k.v === "−" || k.v === "+")) {
            next();
            var u = unary();
            return { v: k.v === "−" ? -u.v : u.v, pct: u.pct };
        }
        return power();
    }
    function term() {
        var a = unary(), n = 1;
        for (;;) {
            var k = peek();
            if (k && k.t === "op" && (k.v === "×" || k.v === "÷" || k.v === "mod")) {
                next();
                var b = unary().v;
                if (k.v === "×") a = { v: a.v * b, pct: false };
                else if (k.v === "÷") { if (b === 0) throw new Error("Cannot divide by zero"); a = { v: a.v / b, pct: false }; }
                else a = { v: a.v - b * Math.floor(a.v / b), pct: false };
                n++;
            } else if (isStart(k)) {
                a = { v: a.v * unary().v, pct: false };   // implicit: 2π, 3(4), 2sin(30)
                n++;
            } else break;
        }
        return a;
    }
    function expr() {
        var a = term().v;
        for (;;) {
            var k = peek();
            if (!(k && k.t === "op" && (k.v === "+" || k.v === "−"))) break;
            next();
            var b = term();
            var d = b.pct ? a * b.v : b.v;            // 200 + 10% = 220
            a = k.v === "+" ? a + d : a - d;
        }
        return a;
    }

    if (!toks.length) throw new Error("Empty");
    var v = expr();
    if (pos < toks.length) {
        if (toks[pos].t === ")") throw new Error("Unmatched )");
        throw new Error("Incomplete");
    }
    if (typeof v !== "number" || isNaN(v)) throw new Error("Undefined");
    if (!isFinite(v)) throw new Error("Too large");
    return Number(v.toPrecision(12));
}

/** Readable number: grouped thousands, trimmed decimals, exponent for very large / small values. */
function format(v) {
    if (v === 0) return "0";
    var a = Math.abs(v);
    if (a >= 1e15 || a < 1e-9) {
        var s = v.toExponential(8).replace(/\.?0+e/, "e");
        var m = /^(-?[\d.]+)e([+-]\d+)$/.exec(s);
        return m ? m[1].replace("-", "−") + "e" + Number(m[2]) : s;
    }
    var str = String(Number(v.toPrecision(12)));
    if (str.indexOf("e") >= 0) str = v.toFixed(12).replace(/0+$/, "").replace(/\.$/, "");
    var neg = str[0] === "-";
    if (neg) str = str.slice(1);
    var parts = str.split(".");
    var ip = parts[0], grouped = "";
    while (ip.length > 3) { grouped = "," + ip.slice(-3) + grouped; ip = ip.slice(0, -3); }
    parts[0] = ip + grouped;
    return (neg ? "−" : "") + parts.join(".");
}

/** Close any open parentheses: "sin(30" → "sin(30)". */
function balance(s) {
    var open = 0;
    for (var i = 0; i < s.length; i++) { if (s[i] === "(") open++; else if (s[i] === ")" && open > 0) open--; }
    while (open-- > 0) s += ")";
    return s;
}

/** A number as it should be re-entered into an expression (no grouping). */
function plain(v) {
    var s = String(Number(v.toPrecision(12)));
    return s.replace("-", "−");
}
