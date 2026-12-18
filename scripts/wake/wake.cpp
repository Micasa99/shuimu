// Illustrative 2D D2Q9 lattice-Boltzmann cylinder wake. Lattice units.
// clang++ -O3 -std=c++17 -ffast-math wake.cpp -o wake && ./wake flow.bin
#include <cmath>
#include <cstdio>
#include <algorithm>
#include <vector>
constexpr int W=384,H=160,D=20,CX=91,CY=H/2,L=W*H;
constexpr float U=.068f, Re=140, omega=1/(.5f+3*U*D/Re);
constexpr int ex[]={0,1,0,-1,0,1,-1,-1,1},ey[]={0,0,1,0,-1,1,1,-1,-1},opp[]={0,3,4,1,2,7,8,5,6};
constexpr float w[]={4.f/9,1.f/9,1.f/9,1.f/9,1.f/9,1.f/36,1.f/36,1.f/36,1.f/36};
struct Grid{float f[9][L];};
struct V{float x,y;};
Grid bank[2];
V flow[L];
bool disc[L];
float eq(int k,float rho,float u,float v){
  float cu=3*(u*ex[k]+v*ey[k]);
  return w[k]*rho*(1+cu+cu*cu*.5f-1.5f*(u*u+v*v));
}
void step(Grid&a,Grid&b){
  // Pull propagation. Periodic y, uniform inlet, zero streamwise gradient at outlet.
  for(int k=0;k<9;k++){
    for(int y=0;y<H;y++){
      int s=((y-ey[k]+H)%H)*W-ex[k];
      std::copy_n(a.f[k]+(s+1),W-2,b.f[k]+y*W+1);
    }
  }
  for(int p=1;p<L-1;p++){
    if(p%W==0 || p%W==W-1) continue;
    if(disc[p]){
      for(int k:{1,2,5,6})std::swap(b.f[k][p],b.f[opp[k]][p]);
      continue;
    }
    float rho=0,u=0,v=0;
    for(int k=0;k<9;k++){
      const float f=b.f[k][p];
      rho+=f; u+=f*ex[k]; v+=f*ey[k];
    }
    u/=rho;v/=rho;flow[p]={u,v};
    for(int k=0;k<9;k++)b.f[k][p]+=omega*(eq(k,rho,u,v)-b.f[k][p]);
  }
  for(int p=0;p<L;p+=W){
    flow[p]={U,0};flow[p+W-1]=flow[p+W-2];
    for(int k=0;k<9;k++){
      b.f[k][p]=eq(k,1,U,0);
      b.f[k][p+W-1]=b.f[k][p+W-2];
    }
  }
}
int main(int argc,char**argv){
  if(argc!=2)return 1;
  for(int p=0;p<L;p++){
    int dx=p%W-CX,dy=p/W-CY;
    disc[p]=dx*dx+dy*dy<=D*D/4;
    float seed=.006f*std::exp(-float(dx*dx+dy*dy)/600);
    for(int k=0;k<9;k++)bank[0].f[k][p]=eq(k,1,disc[p]?0:U,seed);
  }
  int t0=-1;
  float prev=0;
  FILE*out=fopen(argv[1],"wb");
  if(!out)return 2;
  for(int t=0;t<32500;t++){
    step(bank[t%2],bank[1-t%2]);
    float v=flow[CY*W+CX+3*D].y;
    if(!std::isfinite(v))return 3;
    if(prev<=0 && v>0){
      fprintf(stderr,"cross %d\n",t);
      if(t0>=0){fprintf(stderr,"period %d steps\n",t-t0);fclose(out);return 0;}
      if(t>20800)t0=t;
    }
    if(t0>=0 && (t-t0)%8==0)fwrite(flow,sizeof(V),L,out);
    prev=v;
  }
  return 4;
}
