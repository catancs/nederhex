import sqlite3, sys
f, t = sys.argv[1], sys.argv[2]
con = sqlite3.connect(f)
cols = [r[1] for r in con.execute(f"pragma table_info('{t}')") if r[1] not in ('fid','geom') and not r[1].startswith('crs')]
n = con.execute(f"select count(*) from {t}").fetchone()[0]
neg = con.execute(f"select distinct v from (" + " union all ".join(f"select {c} v from {t} where {c}<0" for c in cols) + ")").fetchall()
print("N", n, "negative codes:", sorted(x[0] for x in neg))
keep = [c for c in cols if not any(k in c for k in ('afst','binnen'))] + ['dichtstbijzijnde_grote_supermarkt_afstand_in_km','grote_supermarkt_aantal_binnen_1_km','dichtstbijzijnde_huisartsenpraktijk_afstand_in_km']
codes = sorted(x[0] for x in neg)
for c in keep:
    if c not in cols: continue
    q = f"select sum({c} is null), " + ", ".join(f"sum({c}={k})" for k in codes) + f", sum({c}>=0), min(case when {c}>=0 then {c} end), max({c}) from {t}"
    r = con.execute(q).fetchone()
    print(f"{c:55s} null={r[0]} " + " ".join(f"[{k}]={v}" for k,v in zip(codes, r[1:1+len(codes)])) + f" valid={r[-3]} ({100*(r[-3] or 0)/n:.1f}%) min={r[-2]} max={r[-1]}")
