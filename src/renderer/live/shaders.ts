/**
 * What runs on the graphics card: lines of text (`line*`), sheets and folders (`box*`), the lids with figures (`pan*`) and
 * the ways with their pulses (`strip*`). The layout of `S`, `U` and the line words is written by `engine.ts`.
 *
 * A line is a bar from afar, words closer by, and letters when they can be read. Its first word holds indent, length,
 * kind and when it was born (0: long ago; else a tick of a fifth of a second, counted round to 250); the second the
 * sheet (14 bits) and its number in it (18 bits).
 */
export const WGSL = /* wgsl */ `
struct U{vp:mat4x4f,cam:vec3f,px:f32,day:f32,stride:f32,lit:f32,dist:f32,focus:vec3f,count:f32}
struct S{a:vec4f,b:vec4f,c:vec4f,d:vec4f}
@group(0)@binding(0) var<uniform> u:U;
@group(0)@binding(1) var<storage,read> sheets:array<S>;
@group(0)@binding(2) var<storage,read> lines:array<vec2u>;
@group(0)@binding(3) var<storage,read> text:array<u32>;
@group(0)@binding(4) var atlas:texture_2d<f32>;
@group(0)@binding(5) var samp:sampler;
fn hash(n:u32)->f32{var x=n*747796405u+2891336453u;x=((x>>((x>>28u)+4u))^x)*277803737u;return f32((x>>22u)^x)/4294967295.;}
const Q=array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
struct L{@builtin(position)p:vec4f,@location(0)uv:vec2f,@location(1)col:vec3f,@location(2)a:f32,@location(3)@interpolate(flat)i:vec3u,@location(4)cpx:f32}
@vertex fn lineV(@builtin(vertex_index)v:u32,@builtin(instance_index)ii:u32)->L{
 var o:L;let all=u32(u.count);let id=select(ii*u32(u.stride),ii,ii>=all);if(ii<all&&id>=all){return o;}if(id>=arrayLength(&lines)){return o;}let l=lines[id];let s=sheets[l.y>>18u];let n=l.y&0x3ffffu;
 let ind=f32(l.x&255u);let len=f32((l.x>>8u)&255u);let kind=(l.x>>16u)&255u;let born=f32(l.x>>24u);
 var age=100.;if(born>0.){let k=fract((u.day-born)/249.)*249.;if(k>200.){return o;}age=k*.2;}if(len==0.){return o;}
 let rows=u32(s.b.w);let c=n/rows;let r=n%rows;let p=s.b.y;let cw=p*.4;
 let q=Q[v];var w=vec3f(s.a.x+s.b.x+f32(c)*s.b.z+ind*cw,s.c.x+.004+p*.01,s.a.y+s.b.x+(f32(r)+.5)*p);
 let fall=max(0.,1.-age/.9);w.y+=fall*fall*4.;
 let d=distance(w,u.cam);let px=u.px*d;
 let th=p*.94;let te=max(th*.62,px*1.15);let big=smoothstep(3.,6.,p/px);
 let hh=mix(te,th,big);let ww=max(len*cw,px*1.2);
 w.x+=q.x*ww;w.z+=(q.y-.5)*hh;
 o.p=u.vp*vec4f(w,1.);o.uv=vec2f(q.x*len,q.y);o.cpx=p/px;
 var cov=min(1.,th*.62/te)*min(1.,len*cw/ww)*select(u.stride,1.,ii>=all);
 var col=vec3f(.77,.765,.75);
 if(kind==1u){col=vec3f(.43,.45,.47);}if(kind==2u){col=vec3f(.50,.55,.60);}if(kind==4u){col=vec3f(1.,.985,.95);}
 if(kind==5u){col=mix(mix(vec3f(.45,.95,.42),vec3f(1.,.78,.3),min(1.,0.)),vec3f(.8,.8,.78),max(0.,0.-1.));}
 if(kind==6u){col=vec3f(1.,.42,.46);}if(kind==7u){col=vec3f(1.,.78,.3);}if(kind==8u){col=vec3f(.42,.75,1.);}
 col*=.88+.2*hash(l.y>>18u);
 let fresh=exp(-age/3.6);col=mix(col,vec3f(.75,1.,.72)*1.2,fresh*.5);col+=vec3f(.6,.8,1.)*fall;
 if(s.c.y>.5){col*=vec3f(.40,.46,.56);}
 let far=clamp((d-u.dist)/(u.dist*1.5),0.,1.);
 let up=smoothstep(200.,900.,u.dist);o.col=col*(1.-.3*far)*(1.+.3*up);o.a=mix(min(1.,cov*1.15),1.-pow(1.-min(1.,cov),2.3),up*(1.-big));
 o.i=vec3u(select(0u,1u,s.c.z>=0.),u32(max(s.c.z,0.))+n,u32(ind));return o;}
@fragment fn lineF(o:L)->@location(0)vec4f{
 var a=o.a;var col=o.col;let gx=dpdx(o.uv);let gy=dpdy(o.uv);
 if(o.i.x==1u){let c=u32(max(o.uv.x,0.));let k=o.i.y*100u+o.i.z+c;let b=(text[k>>2u]>>((k&3u)*8u))&255u;let ch=b&127u;
  let ink=select(1.,0.,ch<=32u);let g=ch-min(ch,32u);let cell=vec2f(1./16.,1./6.);
  let uv=(vec2f(f32(g%16u),f32(g/16u))+vec2f(fract(o.uv.x),o.uv.y))*cell;
  let t=textureSampleGrad(atlas,samp,uv,gx*cell,gy*cell).r;let m=smoothstep(4.5,9.,o.cpx);
  let word=smoothstep(1.2,3.,o.cpx);
  a*=mix(mix(1.,ink*.8,word),t*ink,m);if(b>127u){col=mix(col,vec3f(.56,.78,1.),.75*word);}
 }else{let y=abs(o.uv.y-.5);let m=smoothstep(4.,9.,o.cpx);a*=mix(1.,(1.-smoothstep(.22,.3,y))*.42,m);}
 return vec4f(col*a,a);}
struct B{@builtin(position)p:vec4f,@location(0)uv:vec2f,@location(1)n:vec3f,@location(2)w:vec3f,@location(3)@interpolate(flat)k:vec4f}
fn box(v:u32,a:vec4f,y0:f32,y1:f32)->array<vec3f,2>{let f=v/6u;let q=Q[v%6u];var p:vec3f;var n:vec3f;
 if(f==0u){p=vec3f(q.x,1.,q.y);n=vec3f(0,1,0);}else if(f==1u){p=vec3f(q.x,q.y,1.);n=vec3f(0,0,1);}
 else if(f==2u){p=vec3f(q.x,q.y,0.);n=vec3f(0,0,-1);}else if(f==3u){p=vec3f(0.,q.y,q.x);n=vec3f(-1,0,0);}else{p=vec3f(1.,q.y,q.x);n=vec3f(1,0,0);}
 return array<vec3f,2>(vec3f(a.x+p.x*a.z,mix(y0,y1,p.y),a.y+p.z*a.w),n);}
@vertex fn boxV(@builtin(vertex_index)v:u32,@builtin(instance_index)i:u32)->B{let s=sheets[i];var o:B;
 let g=s.b.x*.35;let a=vec4f(s.a.xy+g,s.a.zw-2.*g);
 let r=box(v,a,s.d.y,s.c.x);o.w=r[0];o.n=r[1];o.p=u.vp*vec4f(r[0],1.);o.uv=Q[v%6u];
 o.k=vec4f(s.c.y,s.d.w,s.d.z,s.c.w);return o;}
@fragment fn boxF(o:B)->@location(0)vec4f{
 let g=o.w.xz/40.;let gw=fwidth(g);let sun=normalize(vec3f(-.55,.7,.45));var c=vec3f(.072,.073,.077);
 if(o.k.y>.5){c=vec3f(.030,.031,.033)+vec3f(.005)*o.k.z;}
 let e=min(o.uv,1.-o.uv)/max(fwidth(o.uv),vec2f(1e-6));let line=1.-smoothstep(.4,1.5,min(e.x,e.y));
 let dif=max(dot(o.n,sun),0.);c*=.35+1.05*dif;
 if(o.n.y>.5){c+=vec3f(.13,.135,.145)*line;let gt=select(select(select(vec3f(0.),vec3f(.75,.55,.15),o.k.w>2.5&&o.k.w<9.),vec3f(.2,.5,.85),o.k.w>1.5&&o.k.w<2.5),mix(mix(vec3f(.25,.7,.25),vec3f(.75,.55,.15),min(1.,0.)),vec3f(.1),max(0.,0.-1.)),o.k.w>.5&&o.k.w<1.5);if(o.k.w>.5&&o.k.w<9.){c+=gt*(line*.9+.028);}}
 else{c*=.35+.75*o.uv.y*o.uv.y;}
 let l=1.-smoothstep(.2,1.5,distance(o.w.xz,vec2f(-250.,-120.))/950.);c*=.65+.6*l;
 if(o.k.w>=30.){c=mix(c,vec3f(.16,.50,.20),(o.k.w-30.)*select(.35,1.,o.n.y>.5));}else if(o.k.w>=20.){c=mix(c,vec3f(.85,.16,.2),(o.k.w-20.)*select(.35,1.,o.n.y>.5));}else if(o.k.w>=10.){c=mix(c,vec3f(.10,.36,.62),(o.k.w-10.)*select(.35,1.,o.n.y>.5)*mix(.3,1.,smoothstep(8.,90.,u.dist)));}
 if(o.k.y>.5&&o.k.z<.5&&o.n.y>.5){let gd=abs(fract(g-.5)-.5)/max(gw,vec2f(1e-6));
  let gl=1.-smoothstep(.2,1.2,min(gd.x,gd.y));let far=1.-smoothstep(.1,.45,max(gw.x,gw.y));c+=vec3f(.018,.042,.058)*gl*far;}
 if(o.k.x>.5){c*=.62;}
 return vec4f(c,1.);}
struct T{@builtin(position)p:vec4f,@location(0)uv:vec2f}
struct P{r:vec4f,k:vec4f}
@group(1)@binding(0) var<uniform> pan:P;
@group(1)@binding(1) var shot:texture_2d<f32>;
@vertex fn panV(@builtin(vertex_index)v:u32)->T{let q=Q[v];var o:T;o.uv=q;o.p=u.vp*vec4f(pan.r.x+q.x*pan.r.z,pan.k.x,pan.r.y+q.y*pan.r.w,1.);return o;}
@fragment fn panF(o:T)->@location(0)vec4f{let c=textureSample(shot,samp,o.uv).rgb;let e=min(o.uv,1.-o.uv)/fwidth(o.uv);let l=1.-smoothstep(.5,1.6,min(e.x,e.y));
 let q=min(o.uv,1.-o.uv)*pan.r.zw/min(pan.r.z,pan.r.w);let corner=1.-smoothstep(.16,.2,max(q.x,q.y));
 let rim=select(select(vec3f(.34,.62,.78),vec3f(.58,.52,.86),pan.k.w>.5),vec3f(1.,.36,.42),pan.k.z>.5);
 let thick=(1.-smoothstep(1.8,3.2,min(e.x,e.y)))*corner;
 return vec4f(mix(c,rim,max(l*.6,thick))*pan.k.y,pan.k.y);}
struct Z{@builtin(position)p:vec4f,@location(0)c:vec4f,@location(1)uv:vec2f,@location(2)@interpolate(flat)k:u32}
@vertex fn stripV(@builtin(vertex_index)v:u32,@location(0)a:vec4f,@location(1)b:vec4f,@location(2)c:vec4f,@location(3)e:vec4f)->Z{let q=Q[v];var o:Z;o.uv=q;o.c=c;o.k=select(0u,1u,c.a<0.);
 if(b.w<0.){let g=mix(a.xy,a.zw,q.x);o.k=2u;o.p=u.vp*vec4f(g.x,mix(-b.w,b.x,q.y),g.y,1.);return o;}
 let d=normalize(a.zw-a.xy+vec2f(1e-6));let m=mix(a.xy,a.zw,q.x);
 let y=mix(b.x,e.x,q.x);let px=u.px*distance(vec3f(m.x,y,m.y),u.cam);var wd=max(b.y,b.z*px);if(b.w>0.){wd=min(wd,b.w*px);}let s=m+vec2f(-d.y,d.x)*(q.y-.5)*wd+d*(q.x-.5)*min(wd,.4)*0.;o.p=u.vp*vec4f(s.x,y,s.y,1.);return o;}
@fragment fn stripF(o:Z)->@location(0)vec4f{
 let e=min(o.uv.x,1.-o.uv.x)/max(fwidth(o.uv.x),1e-6);
 if(o.k==1u){let y=(o.uv.y-.5)*2.;let f=exp(-y*y*5.);return vec4f(o.c.rgb*f,0.);}
 if(o.k==2u){let rim=1.-smoothstep(.4,1.6,e);let up=o.uv.y;return vec4f(o.c.rgb*(o.c.a*(.25+.75*up*up)+rim*(.35+.65*up)*min(1.,o.c.a*5.)),0.);}
 return o.c;}
`;
