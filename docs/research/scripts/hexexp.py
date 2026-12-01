import json, math, random, sys
from shapely.geometry import shape, Polygon, mapping
from shapely.ops import unary_union, transform
from shapely import prepared
from pyproj import Transformer
S=sys.argv[1]
d=json.load(open(S+'/gi_gemeente_gegeneraliseerd.json'))
land=unary_union([shape(f['geometry']) for f in d['features']]).buffer(0)  # EPSG:28992
print('land(NEE outline) km2', land.area/1e6)
t28_to_3035=Transformer.from_crs(28992,3035,always_xy=True).transform
t3035_to_4326=Transformer.from_crs(3035,4326,always_xy=True).transform
L=transform(t28_to_3035, land); P=prepared.prep(L)
A=1e6; s=math.sqrt(2*A/(3*math.sqrt(3)))  # side for 1 km2 hexagon (pointy)
w=math.sqrt(3)*s; h=1.5*s
minx,miny,maxx,maxy=L.bounds
out=[]; full=0; clipped=0; dropped=0
j=0; y=miny-s
while y<maxy+s:
    x=minx-w+(w/2 if j%2 else 0)
    while x<maxx+w:
        hexp=Polygon([(x+s*math.cos(math.radians(60*k+30)), y+s*math.sin(math.radians(60*k+30))) for k in range(6)])
        if P.intersects(hexp):
            if P.contains(hexp): frac=1.0; geom=hexp; full+=1
            else:
                inter=hexp.intersection(L); frac=inter.area/A
                if frac<0.05: dropped+=1; x+=w; continue
                geom=hexp; clipped+=1
            g=transform(t3035_to_4326, geom)
            props={'id':len(out),'land':round(frac,3)}
            for k in ['pop','dens','age','inc','gini','hh','elev']: props[k]=round(random.random()*1000,1)
            out.append({'type':'Feature','geometry':mapping(g),'properties':props})
        x+=w
    y+=h; j+=1
print('hexes kept',len(out),'full',full,'partial',clipped,'dropped<5%',dropped)
json.dump({'type':'FeatureCollection','features':out},open(S+'/exp/hex.geojson','w'),separators=(',',':'))
