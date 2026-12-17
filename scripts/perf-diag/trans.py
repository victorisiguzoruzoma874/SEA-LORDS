import json,sys
def analyse(path,label):
    r=json.load(open(path))['results']['bf_transition']; s=r['series']
    ph=s['phases']; fr=s['frames']  # frames [t, js, calls, tris]
    print(f"\n#### {label}: frames {len(fr)}  phases {[(round((t-fr[0][0])/1000),p) for t,p in ph]}")
    enter=next((t for t,p in ph if p), None); leave=next((t for t,p in ph if p is None and enter and t>enter), None)
    def win(t0,secs=20):
        t1=t0+secs*1000
        f=[x for x in fr if t0<=x[0]<=t1]
        dts=[fr[i+1][0]-fr[i][0] for i in range(len(fr)-1) if t0<=fr[i][0]<=t1]
        cnt=lambda L: sum(1 for t in L if t0<=t<=t1)
        return dict(frames=len(f),links=cnt(s['progLog']),vaoCreated=cnt(s['vaoLog']),bufCreated=cnt(s['bufLog']),shadowMapAllocs=cnt(s['shadowLog']),
            maxJsMs=round(max([x[1] for x in f],default=0)),maxFrameGapMs=round(max(dts,default=0)),tris=round(sum(x[3] for x in f)/max(1,len(f))),calls=round(sum(x[2] for x in f)/max(1,len(f))))
    for name,t0 in (('ENTER (you.fight appears)',enter),('LEAVE (you.fight gone)',leave)):
        if t0 is None: print(name,'not observed'); continue
        print(' ',name,'at +%ds'%round((t0-fr[0][0])/1000)); 
        print('    first 20 s after:',win(t0))
        print('    20-40 s after   :',win(t0+20000))
    # steady fight window for tris/calls
    if enter and leave: print('  steady fight (enter+25s..leave):',{k:v for k,v in win(enter+25000,max(1,(leave-enter)/1000-25)).items() if k in('frames','tris','calls')})
    print('  pre-fight (first 20 s):',{k:v for k,v in win(fr[0][0],20).items() if k in('frames','tris','calls','links','vaoCreated')})
analyse(sys.argv[1],sys.argv[2])
