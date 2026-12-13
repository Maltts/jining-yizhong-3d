import * as T from '../vendor/three.module.min.js';

export const seasons = {
  spring: {label:'春', sun:0xfff1d7, sky:0x86c9e6, haze:0.0023, elevation:.91, grass:0x91b955, tint:0xe3f5ff, leaf:[0xa2cc48,0x7abd46,0xccdc63,0x92c759]},
  summer: {label:'夏', sun:0xfff9ec, sky:0x287dd4, haze:0.00145, elevation:1.32, grass:0x508641, tint:0xcde8ff, leaf:[0x367337,0x559737,0x317346,0x5f993d]},
  autumn: {label:'秋', sun:0xffc182, sky:0x618ab7, haze:0.0018, elevation:.64, grass:0xb99950, tint:0xffe3c1, leaf:[0xe8841b,0xf8bb26,0xcf4320,0xf28724]},
  winter: {label:'冬', sun:0xfff1dc, sky:0xaebed4, haze:0.00275, elevation:.48, grass:0xa59b77, tint:0xc3daff, leaf:[0x987245,0xb5975c,0x795835,0xbc9457]},
};
const seed = k => { let n=k; return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296); };
function noiseField() {
  const rng=seed(912);
  const v=new Uint8Array(256*256);
  for(let i=0;i<v.length;i++) v[i]=rng()*256;
  const m=new T.DataTexture(v,256,256,T.RedFormat);
  m.wrapS=m.wrapT=T.RepeatWrapping;
  m.magFilter=T.LinearFilter;
  m.minFilter=T.LinearMipmapLinearFilter;
  m.generateMipmaps=true;
  m.needsUpdate=true;
  return m;
}
const noise=noiseField();
const weather={
  uField:{value:noise},uSnow:{value:0},uWet:{value:0},uNight:{value:0},uSky:{value:new T.Color()},
  uSun:{value:new T.Vector3()},uCover:{value:0},uSolar:{value:new T.Color()}, uAir:{value:new T.Color()}, uSeason:{value:0}
};
export function skyMesh(){
 const sky=new T.Mesh(new T.SphereGeometry(2600,32,16),new T.ShaderMaterial({
   side:T.BackSide,depthWrite:false,fog:false,toneMapped:false,
   uniforms:{...weather,topColor:{value:new T.Color()},midColor:{value:new T.Color()},horizonColor:{value:new T.Color()},bottomColor:{value:new T.Color()}},
   vertexShader:`varying vec3 ray;
     void main(){ ray=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
   fragmentShader:`
    varying vec3 ray;
    uniform vec3 topColor,midColor,horizonColor,bottomColor,uSun,uSolar;
    uniform float uCover,uNight,uSeason;
    uniform sampler2D uField;
    float field(vec2 st){return texture2D(uField,st/256.).r;}
    float fbm(vec2 p) {
      float a=0., w=.53;
      for(int j=0;j<5;j++){a+=field(p)*w;p=mat2(1.68,-1.28,1.28,1.68)*p+17.7; w*=.5;}
      return a;
    }
    void main(){
      vec3 d=normalize(ray);
      float h=max(0.,d.y);
      vec3 s=mix(horizonColor,midColor,smoothstep(0.,.32,h));
      s=mix(s,topColor,smoothstep(.26,.84,h));
      s=mix(s,bottomColor,smoothstep(0.,.15,-d.y));
      float facing=max(0.,dot(d,uSun));
      float day=1.-uNight;
      float glow=pow(facing,22.)*.36+pow(facing,330.)*.48+smoothstep(.99976,.99988,facing);
      s+=uSolar*glow*(1.-uCover*.98)*(.045+day*.91);
      if(h>.008) {
        vec2 uv=d.xz/(h+.04)*vec2(2.2,3.5)+vec2(6.,2.) + vec2(7.5*uSeason,2.5*uSeason);
        float mist=fbm(uv);
        float cloud=smoothstep(.48-uCover*.26-.03*cos(uSeason*3.14),.73-uCover*.25,mist)*smoothstep(.01,.14,h);
        vec3 lit=mix(uSolar,vec3(.88,.94,1.),.56);
        lit=mix(lit,vec3(.52,.58,.66),uCover*.85);
        lit*=.045+day*.98;
        s=mix(s,lit,cloud*(.24+.64*day));
      }
      gl_FragColor=vec4(s,1.);
      #include <colorspace_fragment>
    }`
 }));
 sky.renderOrder=-1000;sky.frustumCulled=false;
 return sky;
}

const wall=`
 float side=1.-smoothstep(.62,.90,abs(wn.y));
 vec2 brick=vec2(dot(w.xz,normalize(vec2(wn.z+.0001,-wn.x))),w.y)/vec2(.255,.079);
 brick.x+=.5*mod(floor(brick.y),2.);
 float stone=hash21(floor(brick));
 vec2 edge=abs(fract(brick)-.5);
 float line=max(smoothstep(.459,.49,edge.x),smoothstep(.40,.49,edge.y))*(1.-smoothstep(.19,.51,max(fwidth(brick.x),fwidth(brick.y))));
 float lod=side*(1.-smoothstep(7.,26.,dist));
 base*=1.+(.24*(stone-.5)+line*.17)*lod+.08*(n-.5);
 base+=vec3(.065,.048,.032)*line*lod;
 base*=.74+.26*smoothstep(.0,2.,w.y);
`;
const paving=`
 vec2 tile=mat2(.9704,-.2414,.2414,.9704)*vec2(w.x,-w.z)/1.26;
 vec2 e=abs(fract(tile)-.5);
 vec2 aa=max(fwidth(tile),vec2(.001));
 vec2 edge=smoothstep(.493-aa*.42,.498+aa*.42,e);
 float line=max(edge.x,edge.y)*(1.-smoothstep(.045,.21,max(aa.x,aa.y)));
 base*=.86+.13*hash21(floor(tile))+.075*(noise2(w.xz*13.)-.5)-line*.4;
 base*=1.-.38*uWet;
 base+=uSky*(.02+uWet*.095)*(1.-abs(dot(wn,eye)));
`;
const water=`
 float ripples=noise2(w.xz*vec2(6.,38.))-.5;
 base=mix(base*vec3(.51,.76,.75),uSky*.73,clamp(.76-abs(eye.y)*1.12+ripples*.19,.10,.76));
 base=mix(base,vec3(.45,.64,.73),uSnow*.75);
`;
const glass=`
 float fresnel=pow(1.-abs(dot(eye,wn)),2.);
 float floorId=floor((w.y+.1)/3.78);
 float row=hash21(vec2(floor((w.x*.9704-w.z*.2414+w.z*.9704+w.x*.2414)*.34),floorId));
 vec3 reflected=reflect(-eye,wn);
 float gradient=smoothstep(-.12,.32,reflected.y);
 base=mix(base*vec3(.57,.82,1.)*(.48+.55*row),uSky*(.45+gradient*.40),clamp(.08+fresnel*.45+.17*gradient,0.,.58));
 totalEmissiveRadiance*=mix(.07,.78,smoothstep(.45,.54,row));
`;
function shade(m,body,snow,wet=false) {
  const key=body+snow+wet;
  m.customProgramCacheKey=()=>key;
  m.onBeforeCompile=s=>{
    Object.assign(s.uniforms,weather);
    s.vertexShader='varying vec3 vCampus;\n'+s.vertexShader.replace('#include <project_vertex>',`
        vec4 campusPos=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          campusPos=instanceMatrix*campusPos;
        #endif
        vCampus=(modelMatrix*campusPos).xyz;
        #include <project_vertex>`);
    s.fragmentShader=`
      varying vec3 vCampus;
      uniform sampler2D uField;
      uniform vec3 uSky;
      uniform float uSnow,uWet,uNight;
      float hash21(vec2 p) {
        vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
        q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);
      }
      float noise2(vec2 v){return texture2D(uField,v/256.).r;}
    `+s.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      {
        vec3 w=vCampus;
        vec3 wn=inverseTransformDirection(normal,viewMatrix);
        vec3 eye=normalize(cameraPosition-w);
        float dist=length(cameraPosition-w);
        float n=noise2(w.xz*.83+w.y*.66);
        vec3 base=diffuseColor.rgb;
        ${body}
        ${snow?`
          float amount=uSnow*smoothstep(.32,.89,wn.y+.16*(n-.5));
          float drift=clamp(.69+.41*n+.13*(noise2(w.xz*7.)-.5),.35,1.);
          base=mix(base,vec3(.79,.858,.916)*(.88+.11*n),amount*drift*${snow.toFixed(2)});
        `:''}
        ${wet?'roughnessFactor=mix(roughnessFactor,.22,uWet);':''}
        diffuseColor.rgb=base;
      }`);
  };
}
function classify(o) {
  const m=o.material,n=m.name;
  if(n.startsWith('Leaf_')){
    m.alphaTest=.34;
    m.side=T.DoubleSide;
    m.shadowSide=T.DoubleSide;
    m.roughness=.93;
    shade(m,`base*=.81+.39*n;
      float dust=noise2(w.xz*5.8+w.y*6.12)*.45+noise2(w.xz*2.7-w.y*3.13)*.42+abs(wn.y)*.13;
      base=mix(base,vec3(.75,.81,.91),uSnow*smoothstep(.43,.68,dust)*.91);
      totalEmissiveRadiance+=base*.14*(1.-uNight);`,0);
   }else if(/BigScreen_StoneBase|T1_GoldBuildingSign/.test(n)){
    shade(m,`vec2 e=vec2(w.x-130.,238.-w.z);
    float sx=dot(e,vec2(.9704,.2414));
    float front=dot(e,vec2(.2414,-.9704));
    if(abs(sx)<7.0 && abs(front-1.1)<.45 && w.y<2.22){
      float beam=exp(-pow(abs(sx-2.82*clamp(floor(sx/2.82+.5),-2.,2.)),2.)/(.3+w.y*.91));
      totalEmissiveRadiance+=base*vec3(1.,.72,.36)*uNight*(.06+.42*beam)*exp(-.49*w.y);
    }`,.4);
  }else if(/TerracottaBrick|OrangeRedBrick/.test(n) && !o.name.includes('Bathhouse'))shade(m,wall,0);
  else if(/Window_Glass|Tower_BlueGlass|Entrance_DoorGlass|Library_StripGlass/.test(n))shade(m,glass,0);
  else if(/PoolWater/.test(n))shade(m,water,0);
  else if(/PlazaStone/.test(n))shade(m,paving,.86,true);
  else if(/RoadDarkGray|Asphalt|WarmSand|Surround_Warm|InnerRoad|TrackRed|TrackApron|TealSurface|BballPad/.test(n))
    shade(m,`base*=.89+.15*noise2(w.xz*18.)+.09*n;
     base*=1.-uWet*.34; totalEmissiveRadiance+=uNight*base*vec3(.043,.062,.108); base+=uSky*uWet*.082*pow(1.-abs(eye.y),3.);`,.74,true);
  else if(/PitchGreen|HedgeGreen|GrassLawn|CentralPark/.test(n))
    shade(m,`base*=.68+.55*n+.24*(noise2(w.xz*26.)-.5);`,1);
  else if(/Roof_|_WhiteRib|ConcreteStep|Railing|_Truss|_Granite|Stone_White|Dome_|Canopy|_Wood|_Solar|_Bark|RedFlowers|Flower_|Stand_Seat/.test(n))
    shade(m,n==='Campus_Bark'?'base*=.61+.61*noise2(w.xz*48.+w.y*1.43);':'',.96);
}

function litter(positions){
  const rng=seed(2105), ge=new T.BufferGeometry(), xyz=[],cols=[];
  const color=new T.Color();
  for (const p of positions) for(let i=0;i<34;i++){
    const a=rng()*6.283,r=.42+3.1*rng(),x=p.x+Math.cos(a)*r,z=p.z+Math.sin(a)*r;
    const size=.041+rng()*.052, u=Math.cos(a)*size, v=Math.sin(a)*size;
    const relX=x-97.9067,relZ=z-83.8458;
    const onPlaza=Math.abs(relX*.9704-relZ*.2414)<32.9 && Math.abs(relX*.2414+relZ*.9704)<123.5;
    const y=(onPlaza ? .427 : .026)+rng()*.009;
    xyz.push(x-u,y,z-v,x-v*.55,y+.012,z+u*.55,x+u,y,z+v,x-u,y,z-v,x+u,y,z+v,x+v*.55,y+.015,z-u*.55);
    color.setHex([0xbf4619,0xe78a22,0xe1ae2c,0xab611d][i%4]).multiplyScalar(.54+rng()*.65);
    for(let j=0;j<6;j++)cols.push(color.r,color.g,color.b);
  }
  ge.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  ge.setAttribute('color',new T.Float32BufferAttribute(cols,3));
  ge.computeVertexNormals();
  const obj=new T.Mesh(ge,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
  obj.receiveShadow=true;
  return obj;
}
export function installSeasons(scene,root){
  root.updateMatrixWorld(true);
  const plants=[],beds=[],lawn=[],points=[],seen=new Set(),v=new T.Matrix4();
  root.traverse(o=>{
    if(!o.isMesh)return;
    let m=o.material;
    if(/Bathhouse|PowerStation/.test(o.parent.name)||/Bathhouse|PowerStation/.test(o.name)){
      o.material=m.clone();return;
    }
    if(!seen.has(m)){classify(o);seen.add(m);}
    if(m.name.startsWith('Leaf_')){
      const kind=m.name.slice(5);
      plants.push({o,kind});
      if(o.isInstancedMesh) {
        for(let i=0;i<o.count;i++){
          o.getMatrixAt(i,v);
          if(kind==='Broadleaf'||kind==='Poplar')points.push(new T.Vector3().setFromMatrixPosition(v.premultiply(o.matrixWorld)));
          o.setColorAt(i,new T.Color(1,1,1));
        }
      }
    }
    if(/Flower_Pink|Flower_Cream|Flower_Leaf|Veg_RedFlowers/.test(m.name))beds.push(o);
    if(/HedgeGreen|GrassLawn|CentralPark|PitchGreen/.test(m.name))lawn.push(m);
  });
  const fall=litter(points);scene.add(fall);
  const clockHands=placeHands(root);
  const flight=leafFall(points);scene.add(flight);
  const bedTufts=softenHedges(root);scene.add(bedTufts);
  const color=new T.Color(),white=new T.Color(1,1,1);
  let last='';
  return (key,hour)=>{
    clockHands(hour);
    if(last===key)return;
    last=key;
    const cfg=seasons[key],winter=key==='winter',autumn=key==='autumn';
    fall.visible=autumn;
    flight.visible=autumn;
    bedTufts.visible=!winter;
    bedTufts.material.color.setHex(cfg.grass);
    for(const o of beds)o.visible=!winter;
    for(const {o,kind} of plants){
      const pine=kind==='Pine',bush=/Shrub|Forsythia/.test(kind);
      o.visible=!winter||pine||bush;
      const m=o.material;
      m.color.copy(white);
      m.alphaTest=pine ? .34 : winter ? .75 : key==='spring' ? .59 : autumn ? .50 : .31;
      const rng=seed(1425);
      for(let i=0;i<(o.count||1);i++){
        color.setHex(cfg.leaf[Math.floor(rng()*4)]);
        if(pine) color.setHex(winter?0x294d45:key==='spring'?0x487941:0x316742);
        else if(kind==='Forsythia'&&key==='spring')color.setHex(0xffcd23);
        else if(kind==='Poplar'&&autumn)color.setHex(0xf2b528);
        if(bush)color.multiplyScalar(.83);
        color.multiplyScalar(.71+.53*rng());
        if(o.isInstancedMesh)o.setColorAt(i,color);else m.color.copy(color);
      }
      if(o.instanceColor)o.instanceColor.needsUpdate=true;
    }
    for(const m of lawn)m.color.setHex(cfg.grass).multiplyScalar(m.name.includes('Hedge') ? .53 : 1);
  };
}
export function setAtmosphere(env,sky,sun,hemi,ambient,renderer,offset){
  const cfg=seasons[env.season];
  const d=env.dark,g=env.weatherBlend,light=(1-d)*(1-.7*g);
  offset.y*=1+(cfg.elevation-1)*(1-d); offset.setLength(140);
  sun.color.lerp(weather.uSolar.value.setHex(cfg.sun),.63*light);
  hemi.color.lerp(weather.uAir.value.setHex(cfg.tint),.52*light);
  ambient.color.lerp(weather.uAir.value,.29*light);
  hemi.intensity+=.46*d;
  ambient.color.lerp(weather.uAir.value.setHex(0x889cc7),.69*d);
  ambient.intensity+=.46*d+.16*g;
  renderer.toneMappingExposure+=.13*d;
  const u=sky.material.uniforms;
  u.topColor.value.lerp(weather.uAir.value.setHex(cfg.sky),light*.86);
  u.midColor.value.lerp(weather.uAir.value,light*.64);
  u.horizonColor.value.lerp(weather.uAir.value.setHex(cfg.tint),light*.29);
  if(env.season==='autumn')u.horizonColor.value.lerp(weather.uAir.value.setHex(0xffe4b7),light*.38);
  weather.uSky.value.copy(u.midColor.value);
  weather.uSolar.value.copy(sun.color);
  weather.uSun.value.copy(offset).normalize();
  weather.uCover.value=g;
  weather.uSeason.value=Object.keys(seasons).indexOf(env.season);
  weather.uNight.value=d;
  weather.uSnow.value=env.season==='winter'?(env.weather==='rain'?1-.37*g:1):env.weather==='snow'?.30*g:0;
  weather.uWet.value=env.weather==='rain'?g:0;
}


// Use the front dial's original 29.5 m pivots for all four faces.
function placeHands(root){
  const old=root.getObjectByName('Building_ClockTower_OtherHands');
  const H=root.getObjectByName('Clock_Hand_H'),M=root.getObjectByName('Clock_Hand_M');
  if(!H||!M||!old)return ()=>{};
  old.visible=false;
  const center=new T.Vector3(72.2,29.5,-19.5),axis=new T.Vector3(0,1,0);
  const hands=[];
  const needle=new T.Mesh(new T.BoxGeometry(.026,1.98,.016),new T.MeshStandardMaterial({color:0x222127}));
  needle.position.y=.56;
  const second=new T.Group();second.add(needle);
  second.position.copy(M.position).sub(center).multiplyScalar(1.016).add(center);
  second.quaternion.copy(M.quaternion);
  root.add(second);
  for (let i=0;i<4;i++) for(const [src,period] of [[H,12],[M,1],[second,1/60]]){
    const item=i?src.clone():src;
    if(i){
      item.position.sub(center).applyAxisAngle(axis,i*Math.PI/2).add(center);
      item.rotateOnWorldAxis(axis,i*Math.PI/2);
      root.add(item);
    }
    hands.push({item,period,rest:item.quaternion.clone()});
  }
  let prev=-1;
  return hour=>{
    if(hour===prev)return;
    prev=hour;
    for(const {item,period,rest} of hands){
      item.quaternion.copy(rest);
      item.rotateZ(-2*Math.PI*hour/period);
    }
  };
}

// Seed individual falling leaves from the deciduous tree instances.
export const windClock={value:0};
function leafFall(trees){
 const rand=seed(1727),p=[],phase=[],colors=[];
 const c=new T.Color();
 for(const t of trees) for(let j=0;j<9;j++){
   phase.push(rand(),rand(),rand());
   p.push(t.x+(rand()-.5)*4.2,0,t.z+(rand()-.5)*4.2);
   c.setHex(j%2?0xd89b21:0xc64915);colors.push(c.r,c.g,c.b);
 }
 const g=new T.BufferGeometry();
 for(const [k,arr] of [['position',p],['phase',phase],['color',colors]]) g.setAttribute(k,new T.Float32BufferAttribute(arr,3));
 const m=new T.ShaderMaterial({
   uniforms:{clock:windClock,dark:weather.uNight},
   transparent:true,depthWrite:false,
   vertexShader:`attribute vec3 phase,color;
   varying vec3 tint;varying float fade;
   uniform float clock,dark;
   void main(){
     float f=fract(phase.x+clock*(.085+.065*phase.y));
     float a=f*10.+phase.z*20.;
     vec3 loc=position+vec3(f*.75+sin(a)*.49,5.4*(1.-f),cos(a)*.53);
     vec4 view=modelViewMatrix*vec4(loc,1.);
     gl_Position=projectionMatrix*view;
     gl_PointSize=clamp(105./(-view.z),1.,19.);
     tint=color*(1.-.85*dark);
     fade=smoothstep(0.,.13,f)*(1.-smoothstep(.86,1.,f))*(1.-smoothstep(27.,50.,length(view.xyz)));
   }`,
   fragmentShader:`varying vec3 tint;varying float fade;
   void main(){ vec2 p=gl_PointCoord-.5;
     if(length(vec2(p.x+p.y,(p.x-p.y)*.55))>.37)discard;
     gl_FragColor=vec4(tint,fade);
     #include <colorspace_fragment>
   }`
 });
 return new T.Points(g,m);
}

// Add irregular shoots only to existing modeled planter surfaces.
function softenHedges(root){
 const random=seed(429),verts=[],uv=[];
 let texture;
 root.traverse(o=>{
   if(!o.isMesh)return;
   if(o.material.name==='Leaf_Shrub')texture=o.material.map;
   if(o.material.name!=='Mat_T1_HedgeGreen')return;
   const geo=o.geometry,index=geo.index, pos=geo.attributes.position;
   const vertex=i=>new T.Vector3().fromBufferAttribute(pos,index?index.getX(i):i).applyMatrix4(o.matrixWorld);
   for(let i=0;i<(index?.count||pos.count);i+=3){
     const a=vertex(i),b=vertex(i+1),c=vertex(i+2);
     const tri=new T.Triangle(a,b,c);
     if(tri.getNormal(new T.Vector3()).y<.91)continue;
     for(let j=0;j<Math.ceil(tri.getArea()*13);j++){
       const u=Math.sqrt(random()),v=random(),s=2*Math.PI*random(),w=.13+random()*.19;
       const p=a.clone().multiplyScalar(1-u).addScaledVector(b,u*(1-v)).addScaledVector(c,u*v);
       const right=new T.Vector3(w*Math.cos(s),0,w*Math.sin(s));
       const high=new T.Vector3(.043,w*1.39,.01);
       p.y-=.074;
       for(const [x,y] of [[-1,0],[1,0],[1,1],[-1,0],[1,1],[-1,1]]){
         verts.push(...p.clone().addScaledVector(right,x).addScaledVector(high,y).toArray());
         uv.push((x+1)/2,1-y);
       }
     }
   }
 });
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.Float32BufferAttribute(verts,3));
 geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geo.computeVertexNormals();
 const shots=new T.Mesh(geo,new T.MeshLambertMaterial({map:texture,side:T.DoubleSide,alphaTest:.43}));
 shots.receiveShadow=true;
 return shots;
}
