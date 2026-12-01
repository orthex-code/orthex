/* Shader sources ported verbatim from the original bundle (see .tasks/clone-ardor.cloud/source/terminal/shaders). */

export const FULLSCREEN_VERT = /* glsl */ `
// Fullscreen quad vertex shader shared by the composite and CRT passes (PlaneGeometry(2,2) in clip space).
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}
`;

export const COMPOSITE_FRAG = /* glsl */ `
// PASS 1 - COMPOSITE. Output size = cols*12 x rows*18 px (one 12x18 block per cell), mipmapped render target.
// uUI      = CharGrid canvas texture (the whole text UI, greyscale levels).
// uWorld   = 3D field render target; inside uRect (cells) each cell samples the world at its centre with a
//            4-tap max dilation (+-3 px x, +-4 px y), maps luminance -> 16-step density glyph (uGlyphs atlas
//            " .,:;-=+*ox%#@MW", 16 x 12px wide) or a block "mosaic" cell (uMosaic 0..1 crossfade),
//            brightness .91*(.28+lum*.85); combined with the UI by max().
// uScan    = 0..1 scan progress (-1 off): +.45 luminance on the row band at rect.y+uScan*rect.h.
// uIntro   = (x, y, opacity) of the 10x7 brand mark composited during the intro.
precision highp float;
uniform sampler2D uUI,uWorld,uGlyphs,uIntroLogo;
uniform vec2 uGrid,uSourceSize;
uniform vec4 uRect;
uniform vec3 uIntro;
uniform float uVisibility,uMosaic,uTime,uScan;
varying vec2 vUv;
float intensity(vec3 c){return dot(c,vec3(.299,.587,.114));}
void main(){
  vec2 cell=vec2(vUv.x,1.-vUv.y)*uGrid;
  vec3 ui=texture2D(uUI,vUv).rgb;
  vec3 outputColor=ui;
  if(uVisibility>.001&&cell.x>=uRect.x&&cell.x<uRect.x+uRect.z&&cell.y>=uRect.y&&cell.y<uRect.y+uRect.w){
    vec2 index=floor(cell)-uRect.xy;
    vec2 uv=(index+.5)/uRect.zw;uv.y=1.-uv.y;
    vec2 d=1./uSourceSize;
    vec3 s=texture2D(uWorld,uv).rgb;
    s=max(s,texture2D(uWorld,uv+vec2(d.x*3.,0.)).rgb);
    s=max(s,texture2D(uWorld,uv-vec2(d.x*3.,0.)).rgb);
    s=max(s,texture2D(uWorld,uv+vec2(0.,d.y*4.)).rgb);
    s=max(s,texture2D(uWorld,uv-vec2(0.,d.y*4.)).rgb);
    float luminance=clamp(pow(intensity(s)*2.25,.7),0.,1.);
    if(uScan>=0.&&intensity(s)>.008)luminance=min(1.,luminance+.45*(1.-smoothstep(0.,1.3,abs(cell.y-(uRect.y+uScan*uRect.w)))));
    float glyphIndex=floor(luminance*15.99);
    vec2 within=fract(cell);
    float glyph=texture2D(uGlyphs,vec2((glyphIndex+within.x)/16.,1.-within.y)).r;
    float mosaic=step(.1,luminance)*(.35+.65*step(.5,luminance));
    mosaic*=step(.1,within.x)*step(within.x,.9)*step(.05,within.y)*step(within.y,.95);
    float ink=mix(glyph,mosaic,uMosaic);
    vec3 projected=vec3(.91)*ink*(.28+luminance*.85);
    // Every visible 3D sample occupies precisely one terminal cell.
    outputColor=max(ui,projected*uVisibility);
  }
  if(uIntro.z>0.){
    // Only add the logo ink. The background's circular clearance and density
    // falloff already exist in the character grid, not in a shader overlay.
    vec2 logoUV=(cell-uIntro.xy)/vec2(10.,7.);
    if(logoUV.x>=0.&&logoUV.x<=1.&&logoUV.y>=0.&&logoUV.y<=1.){
      vec3 mark=texture2D(uIntroLogo,vec2(logoUV.x,1.-logoUV.y)).rgb;
      outputColor=max(outputColor,mark*uIntro.z);
    }
  }
  gl_FragColor=vec4(outputColor,1.);
}`;

export const CRT_GLASS_FRAG = /* glsl */ `
// PASS 2 - CRT GLASS (to the canvas). Barrel lens (x by y^2*curv, y by x^2*curv*.72), pointer parallax .009,
// phosphor tint (r channel * uPhosphor), halation bloom from mip levels (bleed shifted 5 texels, haze 44 texels),
// soft shoulder above .8, interlaced 30 Hz scanlines, 12 Hz grain, edge vignette pow 7 / .27, gain, and the boot
// "aperture" (uBoot opens the picture vertically from the centre).
// Defaults: uCurvature .11, uGlow .9, uGain 1, uCRT 1 (scanlines on), uBoot 0->1, uPointer = eased pointer (-1..1).
// Note: uses textureLod/textureSize -> needs WebGL2 (three r170 compiles ShaderMaterial as GLSL3 with compat defines).
precision highp float;
uniform sampler2D uTerminal;
uniform vec3 uPhosphor,uBleed,uHaze,uBase;
uniform vec2 uResolution,uPointer;
uniform float uTime,uCurvature,uGlow,uGain,uCRT,uBoot;
varying vec2 vUv;
vec3 sampleScreen(vec2 uv){if(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.)return vec3(0.);return textureLod(uTerminal,uv,0.).rgb;}
// The terminal target keeps a mip chain, so every level is a cheaper, wider
// blur of the same frame. Five taps per level round off the box filter.
float bloom(vec2 uv,float lod,vec2 texel){
  vec2 o=texel*exp2(lod)*.8;
  float s=textureLod(uTerminal,uv,lod).r*.4;
  s+=textureLod(uTerminal,uv+o,lod).r*.15;
  s+=textureLod(uTerminal,uv-o,lod).r*.15;
  s+=textureLod(uTerminal,uv+vec2(o.x,-o.y),lod).r*.15;
  s+=textureLod(uTerminal,uv+vec2(-o.x,o.y),lod).r*.15;
  return s;
}
// Rolls channels off above .8 instead of clipping them, so two bright levels
// driven past full scale (a label on a lit bar) stay distinguishable.
vec3 shoulder(vec3 x){return mix(x,.8+.2*(1.-exp(-(x-.8)/.2)),step(.8,x));}
void main(){
  vec2 p=vUv*2.-1.;
  vec2 lens=p;
  lens.x*=1.+p.y*p.y*uCurvature;
  lens.y*=1.+p.x*p.x*uCurvature*.72;
  lens+=uPointer*.009*(1.-min(dot(p,p)*.45,1.));
  vec2 uv=lens*.5+.5;
  vec2 texel=1./vec2(textureSize(uTerminal,0));
  vec3 c=sampleScreen(uv);
  // Phosphor as a film camera saw it (halation): a slightly defocused core
  // driven past full scale, so its strongest channels saturate and it reads
  // hotter (orange burns yellow). The film smears the bloom sideways: a bleed
  // lands a little right of what emits it and stays on top of it, and a haze
  // drifts well to the left across the black glass. Each phosphor carries its
  // own pair (orange bleeds red into a violet haze, green into teal, ...).
  vec2 bleedShift=vec2(texel.x*5.,0.);
  vec2 hazeShift=vec2(texel.x*44.,0.);
  float soft=textureLod(uTerminal,uv,1.).r;
  float near=bloom(uv-bleedShift,2.,texel);
  float mid=bloom(uv-bleedShift,3.5,texel);
  float far=bloom(uv+hazeShift,5.,texel);
  float core=mix(c.r,soft,.2*min(uGlow,1.));
  vec3 bleed=near*mix(uPhosphor,uBleed,.5)*.38+mid*uBleed*.72;
  vec3 haze=far*uHaze*.6;
  c=core*uPhosphor*(1.+.3*uGlow);
  c+=bleed*uGlow*(1.-smoothstep(0.,.8,core)*.2);
  c+=haze*uGlow*(1.-smoothstep(0.,.8,core)*.9);
  c=shoulder(c);
  // Interlaced raster: the beam draws lines about two texels tall (never under
  // 2.6 device pixels, which would alias), and each field, 30 per second,
  // repaints every other line, so the line it left last field has dimmed.
  // Reduced motion freezes uTime and with it a single field.
  float lineY=uv.y*min(.5/texel.y,uResolution.y/2.6);
  float field=mod(floor(uTime*30.),2.);
  float stale=mod(floor(lineY)+field,2.);
  float beam=sin(fract(lineY)*3.14159265);
  float scan=(1.-uCRT*(.2*(1.-beam)+.24*stale))*(1.+.19*uCRT);
  float grain=fract(sin(dot(floor(uv*uResolution),vec2(12.9898,78.233))+floor(uTime*12.))*43758.5453);
  c*=scan;
  c*=1.+(grain-.5)*.04*uCRT;
  float edge=clamp((1.-pow(abs(lens.x),7.))*(1.-pow(abs(lens.y),7.)),0.,1.);
  c*=pow(edge,.27)*uGain;
  float aperture=smoothstep(0.,.035,uBoot-abs(vUv.y-.5)*2.);
  c*=aperture;
  if(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.)c=vec3(0.);
  // Warm glass: unlit areas sit on uBase (Orthex charcoal) instead of black; lit phosphor covers it.
  c=c+uBase*(1.-clamp(max(c.r,max(c.g,c.b))*1.6,0.,1.));
  gl_FragColor=vec4(c,1.);
}`;

export const WORLD_VERT = /* glsl */ `
// 3D field mesh vertex shader (three.js ShaderMaterial; three injects modelMatrix/viewMatrix/projectionMatrix).
varying vec3 vNormal;
varying vec3 vPosition;
void main() {
  vNormal = normalize(mat3(modelMatrix) * normal);
  vPosition = (modelMatrix * vec4(position, 1.)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPosition, 1.);
}
`;

export const WORLD_FRAG = /* glsl */ `
// 3D field mesh fragment shader: greyscale "tone" with a fixed directional light, plus the S-key scan band.
// uTone = per-material grey (0..1), uScan = world-space Y of the sweep (-1 = off).
precision highp float;
uniform float uTone;
uniform float uScan;
varying vec3 vNormal;
varying vec3 vPosition;
void main() {
  float diffuse = max(dot(normalize(vNormal), normalize(vec3(-.4, .8, 1.3))), 0.);
  float light = uTone * (.35 + .65 * diffuse);
  if (uScan >= 0.) light += .45 * (1. - smoothstep(.015, .22, abs(vPosition.y - uScan)));
  gl_FragColor = vec4(vec3(light), 1.);
}
`;
