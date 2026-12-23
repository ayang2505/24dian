// 分数精确运算：避免 1/3 这类中间值出现浮点误差
(function () {
  "use strict";

  function gcd(a, b) {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a || 1;
  }

  function frac(n, d) {
    d = d === undefined ? 1 : d;
    if (d === 0) return null;
    if (d < 0) {
      n = -n;
      d = -d;
    }
    const g = gcd(n, d);
    return { n: n / g, d: d / g };
  }

  function fmt(f) {
    return f.d === 1 ? String(f.n) : f.n + "/" + f.d;
  }

  function is24(f) {
    return f.d !== 0 && f.n === 24 * f.d;
  }

  // 返回 { ok: true, value } 或 { ok: false, reason }
  function apply(op, a, b) {
    if (op === "+") return { ok: true, value: frac(a.n * b.d + b.n * a.d, a.d * b.d) };
    if (op === "-") return { ok: true, value: frac(a.n * b.d - b.n * a.d, a.d * b.d) };
    if (op === "*") return { ok: true, value: frac(a.n * b.n, a.d * b.d) };
    if (op === "/") {
      if (b.n === 0) return { ok: false, reason: "zero" };
      return { ok: true, value: frac(a.n * b.d, a.d * b.n) };
    }
    return { ok: false, reason: "op" };
  }

  window.M24 = { gcd: gcd, frac: frac, fmt: fmt, is24: is24, apply: apply };
})();
