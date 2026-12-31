// ProdSpan companions. Render the sculpted bodies as a strip of true rotations.
// Facial expressions are a separate live layer in the app. See render.sh.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iterator>
#include <vector>
using namespace std;
using F = double;
struct V {
    F x, y, z;
    V operator+(V b) const {return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b) const {return {x-b.x,y-b.y,z-b.z};}
    V operator*(F b) const {return {x*b,y*b,z*b};}
};
F dot(V a,V b) {return a.x*b.x+a.y*b.y+a.z*b.z;}
F len(V p) {return sqrt(dot(p,p));}
V norm(V p) {return p*(1./max(len(p),.0000001));}
F sat(F x) {return clamp(x,0.,1.);}
F smooth(F a,F b,F x) {const F s=sat((x-a)/(b-a));return s*s*(3-2*s);}
V mix(V a,V b,F t) {return a+(b-a)*t;}
V tilt(V p,F a) {return {p.x*cos(a)+p.y*sin(a),p.y*cos(a)-p.x*sin(a),p.z};}
F rounded(F d,F e,F r) {const F h=max(r-abs(d-e),0.);return min(d,e)-h*h/(4*r);}
F sphere(V p,F r) {return len(p)-r;}
F egg(V p,F x,F y,F z) {return (len({p.x/x,p.y/y,p.z/z})-1)*min({x,y,z});}
F cushion(V p,F x,F y,F z,F r) {
    V d{abs(p.x)-x+r,abs(p.y)-y+r,abs(p.z)-z+r};
    return min(0.,max({d.x,d.y,d.z}))+len({max(0.,d.x),max(0.,d.y),max(0.,d.z)})-r;
}
F taper(V p,V a,V b,F r,F s) {
    V u=p-a,v=b-a;
    F t=sat(dot(u,v)/dot(v,v));
    return len(u-v*t)-(r+(s-r)*t);
}
F band(V p,F r,F t) {return hypot(hypot(p.x,p.z)-r,p.y)-t;}

// The small app mascot inherits the crew's studio lighting. Its three swept
// crests echo the original slashes. Keep the star on the near side of the ring.
constexpr int span = 10;
F spanBody(V p,int& material) {
    V t=p-V{0,-.092,0};
    F shell=egg(t,.774,.763,.733);
    F crown=5;
    V q=p;
    F u=sat((p.y-.40)/.5);
    q.x-=.24*u*u;
    for(int i=-1;i<=1;i++) {
        F x=.29*i-.12;
        F y=i==0?.843:(i<0?.743:.728);
        crown=rounded(crown,taper(q,{x,.408,-.016},{x+.04,y,.032},.211,.088),.052);
    }
    shell=rounded(shell,crown,.089);
    V h=tilt(t,.291);
    F c=cos(.408),s=sin(.408);
    F ring=band({h.x,h.y*c+h.z*s+.106,h.z*c-h.y*s},.92,.061);
    V v=tilt(p-V{.793,.144,.412},-.172);
    F vertical=taper({v.x,abs(v.y),v.z},{0,0,0},{0,.177,0},.067,.021);
    F horizontal=taper({abs(v.x),v.y,v.z},{0,0,0},{.152,0,0},.067,.017);
    F star=rounded(vertical,horizontal,.113);
    F d=min({shell,ring,star});
    material=d==shell?0:(d==ring?1:2);
    return d;
}

struct Model {
  int kind;
  // Neutral through the peak of one gesture. Yaw and gesture strips share pose zero.
  F action=0;
  F distance(V p,int& accent) const {
    F base=1.5, ornament=6, gem=6;
    const F g=action;
    V q=p;
    switch(kind) {
      case span: return spanBody(p,accent);
      case 0: { // Orbit
        base=egg(p,.695,.742,.71);
        // Bank the orbit and carry a tiny moon along its front edge.
        q=tilt(p,.30-.52*g);
        F c=cos(.375),s=sin(.375);
        V disk{q.x,q.y*c+q.z*s+.068,q.z*c-q.y*s};
        ornament=band(disk,.868,.062);
        F a=-1.11+2.12*g;
        gem=sphere(disk-V{.887*sin(a),-.015,.887*cos(a)+.045},.106);
        break;
      }
      case 1: { // Bloom
        base=egg(p,.659,.644,.653);
        for(int i=0;i<6;i++) {
            F open=g*(i%2?.92:1.);
            V u=tilt(p,i*3.14159265/3+.15-g*.195);
            base=rounded(base,egg(u-V{0,.535+.098*open,.032-.155*open},
                         .302-.034*g,.306+.028*open,.422-.05*open),.138);
        }
        break;
      }
      case 2: { // Pico
        base=egg(p-V{0,-.070,0},.751,.695,.713);
        // The two ears react in sequence. Inset gold discs stay on their hinges.
        F lift=p.x<0?sin(2.46*g):smooth(.22,1.,g);
        q.x=abs(q.x);
        V ear=tilt(q-V{.448+.045*lift,.47+.134*lift,-.034},.27+.34*lift);
        base=rounded(base,egg(ear,.302,.301,.295),.129);
        gem=egg(ear-V{.019,.037,.223},.153,.157,.088);
        break;
      }
      case 3: { // Forge
        base=egg(p-V{0,-.11,0},.737,.659,.673);
        q=tilt(p-V{-.056*g,.037+.131*g,0},-.103+.263*g);
        q.y-=.18+(.12-.088*g)*q.z;
        F dome=max(egg(q,.72,.536,.69),.014-q.y);
        F rim=egg(q-V{0,0,.039},.837,.078,.80);
        F rib=max(egg(q,.114,.605,.722),-q.y);
        q.x=abs(q.x);
        F side=max(egg(q-V{.309,0,0},.072,.485,.648),-q.y);
        ornament=rounded(rounded(rounded(dome,rim,.038),rib,.037),side,.025);
        gem=egg(q-V{.015,.185,.687},.085,.085,.044);
        break;
      }
      case 4: { // Ember
        base=egg(p-V{0,-.176,0},.717,.633,.653);
        q.x+=.185*sin(p.y*5.7)*g*smooth(0,.63,p.y);
        base=rounded(base,egg(tilt(q-V{-.094,.172,0},.224),.43,.492,.44),.134);
        base=rounded(base,taper(q,{-.11,.38,0},{-.318+.109*g,.795+.079*g,.02},.293,.061),.144);
        base=rounded(base,taper(q,{.405,.031,0},{.545-.103*g,.425+.194*g,-.009},.257,.061),.105);
        break;
      }
      case 5: { // Wisp
        V u=p;
        u.x+=.102*sin(5.3*p.y+4.7*g)*g*smooth(.06,-.58,p.y);
        u.y=max(0.,u.y);
        u.x*=1.+.085*min(0.,p.y);
        base=egg(u,.708,.761,.639);
        const F hem=p.y+.625+(.080+.036*g)*cos(12.45*p.x-4.72*g);
        base=-rounded(-base,hem,.238);
        break;
      }
      case 6: { // Scout
        base=egg(p-V{0,-.209,0},.728,.589,.65);
        V ear=tilt(p-V{-.286,.391+.047*g,0},.569-.56*g);
        V far=tilt(p-V{.214,.448-.054*g,-.068},-.096-.577*g);
        base=rounded(base,egg(ear,.18,.438,.192),.11);
        base=rounded(base,egg(far,.184,.454,.215),.128);
        gem=min(egg(ear-V{0,.071,.145},.078,.256,.057),egg(far-V{0,.08,.163},.078,.264,.065));
        break;
      }
      case 7: { // Regent
        base=egg(p-V{0,-.113,0},.735,.662,.675);
        q=tilt(p,.275-.423*g)-V{0,.468+.094*g,.0};
        q.x=abs(q.x);
        F height=q.y+.05;
        F points=.334-.9*min(q.x,abs(q.x-.365));
        F crown=max(max(hypot(q.x,q.z)-.305-height*.32,-height-.034),height-points);
        ornament=rounded(crown-.028,band(q,.331,.049),.022);
        ornament=rounded(ornament,sphere(q-V{.353,.283,.098},.06),.055);
        ornament=rounded(ornament,sphere(q-V{0,.28,.311},.066),.055);
        gem=egg(q-V{0,.092,.348},.071,.086,.055);
        break;
      }
      case 8: { // Val
        q.x=hypot(q.x,.085)/(1.+.081*g);
        q.y-=.127*g*smooth(-.21,.59,p.y);
        F lobe=egg(tilt(q-V{.321,.219,0},-.23),.495,.511,.488);
        F tip=egg(tilt(q-V{.167,-.108,0},-.69),.341,.685,.407);
        base=rounded(egg(p-V{0,-.062,0},.537,.544,.498),rounded(lobe,tip,.12),.115);
        base=rounded(base,taper(p,{0,-.331,0},{0,-.62,0},.352,.124),.152);
        break;
      }
      case 9: { // Volt
        base=rounded(cushion(p-V{-.033,-.048,0},.691,.662,.555,.463),egg(p,.705,.667,.657),.155);
        q=tilt(p-V{.491+.09*g,.423+.134*g,.523+.072*g},-.129+.28*g);
        F a=taper({q.x,q.y,0},{.129,.333,0},{-.135,-.03,0},.008,.032);
        F b=taper({q.x,q.y,0},{-.117,-.309,0},{.129,.06,0},.008,.031);
        F cross=taper({q.x,q.y,0},{-.135,-.03,0},{.129,.06,0},.036,.036);
        ornament=-rounded(-min({a,b,cross}),.025-abs(q.z+.26*q.x+.28*q.y),.05)-.048;
        break;
      }
    }
    accent=gem<min(base,ornament)?2:ornament<base;
    return min({base,ornament,gem});
  }
  F sample(V p) const {int a;return distance(p,a);}
  V normal(V p) const {
    const F s=.0018;
    V a{s,0,0},b{0,s,0},c{0,0,s};
    return norm({sample(p+a)-sample(p-a),sample(p+b)-sample(p-b),sample(p+c)-sample(p-c)});
  }
};
// Silver cyclorama with high strip lights, black flags and a low warm reflector.
V studio(V v) {
  F h=v.y+.085*v.x, w=v.x+.147*v.y;
  V c=mix({.75,.795,.833},{.96,.97,.985},smooth(-.04,.93,h));
  c=mix(c,{.19,.221,.265},smooth(.72,.97,h));
  c=mix(c,{.063,.076,.103},smooth(-.302,-.398,h));
  c=mix(c,{.82,.845,.88},smooth(-.52,-.96,h));
  c=mix(c,{.986,1.,1.},smooth(.48,.61,h)*smooth(.68,.635,h));
  c=mix(c,{.14,.169,.207},smooth(.63,.88,abs(w))*.925);
  c=mix(c,{.977,.998,1.},smooth(.70,.736,-w)*smooth(.91,.82,-w)*smooth(.01,.34,h+.22));
  c=mix(c,{1.,1.,1.},smooth(.92,.971,w));
  c=mix(c,{.98,.994,1.},smooth(.818,.877,-w)*smooth(-.25,-.375,h));
  c=mix(c,{.11,.123,.143},smooth(.012,-.27,v.z)*smooth(.05,.264,h));
  c=mix(c,{.31,.346,.39},smooth(-.72,-.85,h)*smooth(-.99,-.908,h));
  c=mix(c,{.9,.943,1},smooth(-.13,-.685,v.z)*smooth(-.126,-.362,h));
  c=mix(c,{1,.64,.476},smooth(-.505,-.826,v.z)*smooth(-.27,-.38,h)*.27);
  return c;
}

// The two colours meet at the studio horizon. Store them in object space so
// the finish follows the sculpt, independently of the moving reflections.
struct Finish {
    V upper, lower, trim;
};
constexpr Finish finishes[] = {
    {{.47,.116,1.},    {1.,.154,.754}, {1.,.796,.347}}, // Orbit, champagne ring
    {{1.,.035,.453},   {.899,.325,1.}, {}},              // Bloom
    {{.24,.909,.044},  {.98,.89,.042},   {1,.647,.042}},            // Pico
    {{.019,.38,1.},    {.062,.96,.902}, {1.,.774,.034}}, // Forge, gold helmet
    {{1.,.052,.057},   {1.,.71,.039}, {}},               // Ember
    {{.022,.724,.671}, {.42,1.,.844}, {}},               // Wisp
    {{1.,.135,.363},   {1.,.688,.266}, {1.,.909,.521}},              // Scout
    {{.023,.121,.79},  {.039,.504,1.}, {1.,.618,.012}},  // Regent, amber crown
    {{.97,.01,.145},   {1.,.311,.618}, {}},              // Val
    {{.159,.204,1.},   {.211,.89,1.}, {.971,1.,.022}},   // Volt, yellow bolt
    {{1.,.145,.048},   {1.,.672,.16}, {1.,.728,.287}},   // Span, warm gold ring
};

V metal(int kind,V p,int material,V reflection) {
    const Finish& f=finishes[kind];
    const F h=p.y+.088*p.x;
    F blend=smooth(-.093,-.689,h);
    V tint=mix(f.upper,f.lower,blend);
    switch(kind){
      case 0: tint=mix(tint,{.745,.321,1},smooth(.13,.73,h)); break;
      case 1: tint=mix(tint,{1.,.39,.42},smooth(.09,.87,h)); break;
      case 2: tint=mix(tint,{.03,.799,.411},smooth(.08,.72,h)); break;
      case 4: tint=mix(tint,{1.,.008,.331},smooth(.05,.784,h)); break;
      case 5: tint=mix(tint,{.025,.377,.947},smooth(.091,.835,h)); break;
      case 6: tint=mix(tint,{1.,.511,.15},smooth(.27,.738,h)); break;
      case 7: tint=mix(tint,{.396,.142,1.},smooth(-.078,.57,h)); break;
      case 8: tint=mix(tint,{1.,.141,.486},smooth(.018,.601,h)); break;
      case 9: tint=mix(tint,{.583,.059,1.},smooth(.066,.767,h)); break;
    }
    if(material) tint=f.trim;
    if(material==2){
        if(kind==0) tint={.71,.965,1.};
        if(kind==3) tint={.062,.307,.657};
        if(kind==7) tint={.979,.032,.192};
    }
    F v=dot(reflection,{.213,.715,.072});
    V base=tint*((material?.328:.49)+v*(material?1.033:.805));
    // Bounce the local metal back into the shadow band below the eyes.
    base=base+(tint*.193+V{.041,.016,.066})*smooth(.71,.092,v);
    if(material==1 && (kind==0||kind==3||kind==7))
        base=base+V{.254,.095,.012}*smooth(.87,.08,v);
    return mix(base,reflection,.029+.845*smooth(.882,.997,v));
}

// Lift the darkest reflections on the coral shell for the 16px favicon.
V spanFinish(V p,int material,V reflection) {
    const auto& f=finishes[span];
    F v=dot(reflection,{.213,.715,.072});
    F lat=p.y+.107*p.x;
    V tint=mix(f.upper,f.lower,smooth(-.156,-.71,lat));
    tint=mix(tint,{1.,.03,.415},smooth(.119,.788,lat));
    V base=tint*(.52+v*.785)+V{.277,.017,.042}*smooth(.764,.12,v);
    base=base+V{.124,.025,.199}*smooth(.76,.22,v)*smooth(-.17,-.46,lat);
    if(material) {
        V gold=material==1?f.trim:V{1,.856,.256};
        base=gold*(.335+v)+V{.164,.066,.013}*smooth(.718,.168,v);
    }
    return mix(base,reflection,.018+.82*smooth(.89,.998,v));
}

V light(const Model& shape,V p,int accent,F c,F s) {
    V n=shape.normal(p);
    V eye{-s,0,c};
    F view=sat(dot(n,eye));
    V local=n*(2*view)-eye;
    V r={local.x*c+local.z*s,local.y,local.z*c-local.x*s};
    V color=shape.kind==span?spanFinish(p,accent,studio(r)):metal(shape.kind,p,accent,studio(r));
    F ao=0;
    for(F t:{.035,.091,.187,.34})ao+=sat(1-shape.sample(p+n*t)/t);
    color=color*(.866+.134*sat(n.y+.47));
    color=color+V{.037,.033,.031}*smooth(.42,.794,view);
    F glint=pow(sat(dot(r,norm({-.511,.56,.71}))),28.);
    color=mix(color,{1,1,1},.95*glint);
    color=mix(color,{.92,.954,1.},pow(1-view,3.2));
    return color*max(.28,1.-.19*ao);
}
int main(int argc,char** argv) {
    if(argc!=5&&argc!=6)return 2;
    const bool gesture=argc==6;
    const int kind=atoi(argv[1]);
    if(kind<0||kind>=int(size(finishes)))return 2;
    const int size=atoi(argv[2]), frames=atoi(argv[3]), aa=atoi(argv[4]);
    if(size<1||frames<1||aa<1||size>1024||frames>32||aa>4)return 2;
    const int width=size*frames;
    vector<unsigned char> pixels(size*width*4);
    #pragma omp parallel for schedule(dynamic,2)
    for(int j=0;j<size;j++)for(int i=0;i<width;i++) {
      F t=frames==1?0.:F(i/size)/(frames-1);
      const Model shape{kind,gesture?t:0.};
      F a=gesture||frames==1?0:.29*(2.*t-1);
      F c=cos(a),s=sin(a);
      V sum{};int coverage=0;
      for(int x=0;x<aa;x++)for(int y=0;y<aa;y++){
        F u=2*((i%size+(x+.5)/aa)/size)-1,v=1.-2*((j+(y+.5)/aa)/size);
        V pos{c*u-s*1.12,v,s*u+c*1.12};
        for(int k=0;k<96;k++) {
          int accent=0;
          F d=shape.distance(pos,accent);
          if(d<.00035){
            sum=sum+light(shape,pos,accent,c,s);
            coverage++;
            break;
          }
          pos=pos+V{s,0,-c}*(d*.795);
          if(pos.z < -.675)break;
        }
      }
      auto* out=&pixels[4*(j*width+i)];
      int chan=0;
      for(F component:{sum.x,sum.y,sum.z})out[chan++]=round(255*sat(component/max(1,coverage)));
      out[3]=round(255.*coverage/(aa*aa));
    }
    return fwrite(pixels.data(),1,pixels.size(),stdout)==pixels.size()?0:1;
}
