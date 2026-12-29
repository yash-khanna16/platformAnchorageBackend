// Smoke test for the name and the companies on the login page. Read-only, and it names nobody.
//
//   node scripts/smoke-brand.mjs http://localhost:8001

const base = process.argv[2] ?? "http://localhost:8000";
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};

const res = await fetch(`${base}/api/brand`, { signal: AbortSignal.timeout(20 * 1000) });
const brand = await res.json().catch(() => null);
check("the name and the year are there", res.status === 200 && !!brand?.name && Number.isInteger(brand?.since), `got ${res.status}: has the database script run?`);
const companies = brand?.companies ?? [];
let broken = 0;
for (const { logo } of companies.filter(({ logo }) => logo)) {
  const picture = await fetch(`${base}/api/brand/logo/${logo.file}`, { signal: AbortSignal.timeout(20 * 1000) });
  if (picture.status !== 200 || !(picture.headers.get("content-type") ?? "").startsWith("image/")) broken++;
}
check(`every logo opens (${companies.length} companies)`, broken === 0, `${broken} do not`);

console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
