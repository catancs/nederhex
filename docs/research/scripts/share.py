import sys, numpy as np, pandas as pd, h3
if len(sys.argv) < 2: sys.argv = [sys.argv[0], "data/raw"]  # path to the raw downloads
import os; exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "hexexp.py")).read().split("for year, f100")[0])
for year, f100, t100, f500, t500 in [("2024","cbs_vk100_2024_v2.gpkg","cbs_vk100_2024","cbs_vk500_2024_v2.gpkg","cbs_vk500_2024"),("2025","cbs_vk100_2025_v1.gpkg","cbs_vk100_2025","cbs_vk500_2025_v1.gpkg","cbs_vk500_2025")]:
    a = load(f100,t100,100); b = load(f500,t500,500)
    a = a[a.aantal_inwoners>0].copy()
    a["p500"] = ["E%04dN%04d"%(e-e%5,n-n%5) for e,n in zip(a.E,a.N)]
    a["o65"] = a.aantal_inwoners_65_jaar_en_ouder.clip(lower=0); a["s65"] = (a.aantal_inwoners_65_jaar_en_ouder<0).astype(int)
    nat_true = b.aantal_inwoners_65_jaar_en_ouder.clip(lower=0).sum()/b.aantal_inwoners.clip(lower=0).sum()
    nat_100 = a.o65.sum()/a.aantal_inwoners.sum()
    print(f"\n== {year}: national 65+ share from 500m {nat_true:.3f}; naive from published 100m {nat_100:.3f}; upper bound (+4 per suppressed) {(a.o65.sum()+4*a.s65.sum())/a.aantal_inwoners.sum():.3f}; midpoint (+2) {(a.o65.sum()+2*a.s65.sum())/a.aantal_inwoners.sum():.3f}")
    lon, lat = T.transform(a.x.values, a.y.values)
    for name in ["h3_7","h3_8","rd_1km2"]:
        key = np.array([h3.latlng_to_cell(la,lo,int(name[-1])) for la,lo in zip(lat,lon)]) if name.startswith("h3") else rdhex(a.x.values.astype(float),a.y.values.astype(float),1.0)
        h = a.assign(k=key).groupby("k").agg(pop=("aantal_inwoners","sum"), o65=("o65","sum"), s65=("s65","sum"))
        h = h[h["pop"]>=5]
        width = 4*h.s65/h["pop"]
        print(f"  {name:8s} 65+ share bound width (max 4 per suppressed cell / pop): median {width.median()*100:.1f} pp; share of hexes with width <=5pp {(width<=0.05).mean()*100:.1f}%; <=10pp {(width<=0.10).mean()*100:.1f}%; hexes pop>=100: {(h['pop']>=100).sum()} of {len(h)}")
